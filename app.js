/* Visitas Cacau — mapa de propriedades com marcação de visitas compartilhada (Supabase).
   Cada técnico entra com e-mail e senha. As visitas ficam no banco e todos veem o mesmo mapa.
   Sem internet: a marcação fica na fila do aparelho e é enviada quando o sinal voltar. */
(() => {
  "use strict";

  // Estas duas informações são públicas por natureza; a proteção vem das regras (RLS) do banco.
  const SUPABASE_URL = "https://svsstinnurblhevutxvw.supabase.co";
  const SUPABASE_KEY = "sb_publishable_6-DEsDeZDxMYcgBGCL09Cg__4lvW-Q1";

  const K_PROPS = "vc_props";       // cópia local das propriedades (para abrir sem sinal)
  const K_VIS = "vc_vis";           // cópia local das visitas
  const K_FILA = "vc_fila";         // ações feitas sem internet, aguardando envio
  const $ = (s) => document.querySelector(s);

  const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  let usuario = null;
  let itens = [];
  let visitas = {};                 // propriedade_id -> { id, client_id, visitada_em, usuario_email }
  let filtro = "todas";
  let mapa, marcadores = {}, selecionado = null, marcadorVoce = null, canal = null;

  // ---------- Utilidades ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ha = (v) => (v == null ? null : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " ha");
  const foneFmt = (d) => (d && d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : "—");
  const dataFmt = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const ler = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const gravar = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const nome = (e) => String(e || "").split("@")[0];

  function status() {
    const fila = ler(K_FILA, []).length;
    const el = $("#status");
    if (!navigator.onLine) { el.textContent = fila ? `Sem sinal · ${fila} a enviar` : "Sem sinal"; el.className = "status off"; }
    else if (fila) { el.textContent = `Enviando ${fila}…`; el.className = "status off"; }
    else { el.textContent = "Sincronizado"; el.className = "status"; }
  }

  // ---------- Login ----------
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true; btn.textContent = "Entrando…";
    $("#loginErro").hidden = true;
    const { error } = await sb.auth.signInWithPassword({ email: $("#email").value.trim(), password: $("#senha").value });
    btn.disabled = false; btn.textContent = "Entrar";
    if (error) {
      $("#loginErro").textContent = /invalid/i.test(error.message) ? "E-mail ou senha incorretos." : "Não foi possível entrar. Verifique a internet.";
      $("#loginErro").hidden = false;
    }
  });

  sb.auth.onAuthStateChange((evento, sessao) => {
    if (sessao?.user && !usuario) {
      usuario = sessao.user;
      setTimeout(iniciar, 0); // fora do callback, como recomenda a biblioteca
    } else if (!sessao && evento === "SIGNED_OUT") {
      location.reload();
    }
  });

  async function iniciar() {
    $("#login").hidden = true;
    $("#usuario").textContent = "Conectado como " + usuario.email;
    registrarAcesso();
    await carregar();
    iniciarMapa();
    enviarFila();
    ouvirMudancas();
  }

  function registrarAcesso() {
    if (sessionStorage.getItem("vc_acesso")) return; // um registro por vez que o site é aberto
    sessionStorage.setItem("vc_acesso", "1");
    sb.from("acessos").insert({ dispositivo: navigator.userAgent.slice(0, 300) }).then(() => {});
  }

  // ---------- Dados ----------
  async function carregar() {
    const [p, v] = await Promise.all([
      sb.from("propriedades").select("id,n,municipio,lat,lon,dados").order("n"),
      sb.from("visitas").select("id,client_id,propriedade_id,visitada_em,usuario_email").is("cancelada_em", null).order("visitada_em"),
    ]);
    if (!p.error && p.data.length) {
      itens = p.data.map((r) => ({ id: r.id, n: r.n, municipio: r.municipio, lat: r.lat, lon: r.lon, ...r.dados }));
      gravar(K_PROPS, itens);
    } else {
      itens = ler(K_PROPS, []); // sem sinal: usa a última cópia
    }
    if (!v.error) {
      visitas = {};
      v.data.forEach((r) => { visitas[r.propriedade_id] = r; });
      gravar(K_VIS, visitas);
    } else {
      visitas = ler(K_VIS, {});
    }
    aplicarFila();
    $("#titulo").textContent = "Visitas Cacau" + (itens[0] ? " — " + itens[0].municipio : "");
    if (!itens.length) alert(p.error ? "Sem internet e sem cópia salva. Abra com sinal pelo menos uma vez." : "Nenhuma propriedade cadastrada no banco.");
  }

  // As ações ainda não enviadas valem por cima do que veio do banco
  function aplicarFila() {
    ler(K_FILA, []).forEach((a) => {
      if (a.tipo === "marcar") visitas[a.propriedade_id] = { client_id: a.client_id, visitada_em: a.visitada_em, usuario_email: usuario.email, pendente: true };
      else delete visitas[a.propriedade_id];
    });
  }

  async function enviarFila() {
    let fila = ler(K_FILA, []);
    status();
    if (!fila.length || !navigator.onLine) return;
    for (const a of [...fila]) {
      let erro;
      if (a.tipo === "marcar") {
        ({ error: erro } = await sb.from("visitas").upsert(
          { client_id: a.client_id, propriedade_id: a.propriedade_id, visitada_em: a.visitada_em },
          { onConflict: "client_id", ignoreDuplicates: true }));
      } else {
        const q = sb.from("visitas").update({ cancelada_em: a.quando, cancelada_por: usuario.email }).is("cancelada_em", null);
        ({ error: erro } = await (a.id ? q.eq("id", a.id) : q.eq("client_id", a.client_id)));
      }
      if (erro) { console.warn("Falha ao enviar, tentará de novo:", erro.message); break; }
      fila = fila.filter((x) => x !== a);
      gravar(K_FILA, fila);
    }
    status();
    if (!fila.length) await recarregarVisitas();
  }

  async function recarregarVisitas() {
    const { data, error } = await sb.from("visitas").select("id,client_id,propriedade_id,visitada_em,usuario_email").is("cancelada_em", null).order("visitada_em");
    if (error) return;
    visitas = {};
    data.forEach((r) => { visitas[r.propriedade_id] = r; });
    aplicarFila();
    gravar(K_VIS, visitas);
    atualizar(true);
  }

  // Quando outro técnico marca/desmarca, o mapa atualiza sozinho
  function ouvirMudancas() {
    if (canal) return;
    canal = sb.channel("visitas").on("postgres_changes", { event: "*", schema: "public", table: "visitas" }, () => recarregarVisitas()).subscribe();
  }

  window.addEventListener("online", enviarFila);
  window.addEventListener("offline", status);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && usuario) enviarFila().then(recarregarVisitas); });

  // ---------- Mapa ----------
  function iniciarMapa() {
    if (mapa || !itens.length) return;
    mapa = L.map("mapa", { zoomControl: false });
    L.control.zoom({ position: "bottomleft" }).addTo(mapa);

    const ruas = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" });
    const satelite = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagens &copy; Esri" });
    const rotulos = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19 });
    const sat = L.layerGroup([satelite, rotulos]);
    sat.addTo(mapa);
    L.control.layers({ "Satélite": sat, "Mapa de ruas": ruas }, null, { position: "topright" }).addTo(mapa);

    const leg = L.control({ position: "bottomright" });
    leg.onAdd = () => {
      const d = L.DomUtil.create("div", "legenda");
      d.innerHTML = '<div><i style="background:var(--pendente)"></i>Pendente</div><div><i style="background:var(--visitada)"></i>Visitada</div>';
      return d;
    };
    leg.addTo(mapa);
    leg.getContainer().style.marginBottom = "84px";

    itens.forEach((it) => {
      const m = L.marker([it.lat, it.lon], { icon: icone(it), title: `${it.n}. ${it.produtor}` }).addTo(mapa);
      m.bindPopup(() => popup(it), { maxWidth: 320, autoPanPaddingTopLeft: [10, 70] });
      m.on("popupopen", () => selecionar(it.id));
      m.on("popupclose", () => { if (selecionado === it.id) selecionar(null); });
      marcadores[it.id] = m;
    });

    mapa.fitBounds(L.latLngBounds(itens.map((i) => [i.lat, i.lon])), { padding: [30, 30] });
    if (window.innerWidth > 700) document.body.classList.add("painel-aberto");
    setTimeout(() => mapa.invalidateSize(), 300);
    atualizar();
  }

  function icone(it) {
    const cls = ["pino", visitas[it.id] ? "ok" : "", selecionado === it.id ? "sel" : ""].join(" ");
    return L.divIcon({ className: "", html: `<div class="${cls}"><span>${it.n}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28] });
  }

  function mensagemWhatsApp(it) {
    return [
      `Olá, ${it.produtor.split(" ")[0]}! Tudo bem? Quem me passou seu contato foi o(a) [Nome de quem indicou].`,
      `Meu nome é Mileni, sou aluna de mestrado da UNIR de Cacoal, e estou pesquisando sobre a produção de cacau em São Felipe.`,
      `Estou visitando alguns produtores locais para ouvir quem está no dia a dia da lavoura e enriquecer minha dissertação.`,
      `A visita seria rápida e sem compromisso comercial.`,
      `Podemos combinar um dia da semana que seja bom para você?`,
    ].join("\n\n");
  }

  function popup(it) {
    const v = visitas[it.id];
    const area = [it.areaSeminal != null && `Seminal ${ha(it.areaSeminal)}`, it.areaClonal != null && `Clonal ${ha(it.areaClonal)}`].filter(Boolean).join(" · ") || "—";
    const rota = `https://www.google.com/maps/dir/?api=1&destination=${it.lat},${it.lon}&travelmode=driving`;
    const zap = it.fone ? `https://wa.me/55${it.fone}?text=${encodeURIComponent(mensagemWhatsApp(it))}` : "#";
    const linhas = [
      ["Endereço", it.endereco],
      ["Distrito", it.distrito],
      ["Telefone", foneFmt(it.fone)],
      ["Cód. prop.", it.codigo],
      ["Área", area],
      ["Produção est.", it.producao != null ? it.producao.toLocaleString("pt-BR") : "—"],
      ["Proprietário?", it.proprietario + (it.categoria ? ` (${it.categoria})` : "")],
      ["Fermenta", it.fermenta + (it.ondeFermenta ? ` — ${it.ondeFermenta}` : "")],
      ["Seca", it.seca + (it.ondeSeca ? ` — ${it.ondeSeca}` : "")],
      ["Adubação", it.adubacao],
      ["Irrigação", it.irrigacao],
      ["Assist. técnica", it.assistencia + (it.instituicao ? ` — ${it.instituicao}` : "")],
    ].filter(([, val]) => val);

    const div = document.createElement("div");
    div.className = "pp";
    div.innerHTML = `
      <h3>${it.n}. ${esc(it.produtor)}</h3>
      <div class="sub">${esc(it.propriedade)}</div>
      <dl>${linhas.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val)}</dd>`).join("")}</dl>
      <div class="acoes">
        <a class="rota" href="${rota}" target="_blank" rel="noopener">🧭 Rota</a>
        <a class="zap ${it.fone ? "" : "off"}" href="${zap}" target="_blank" rel="noopener">💬 WhatsApp</a>
        ${v ? `<div class="quando">✔ Visitada em ${esc(dataFmt(v.visitada_em))}</div>
               <div class="quem">por ${esc(nome(v.usuario_email))}${v.pendente ? " · aguardando sinal para enviar" : ""}</div>
               <button class="marcar desfazer">Desmarcar visita</button>`
            : `<button class="marcar">✔ Marcar como visitada</button>`}
      </div>`;
    L.DomEvent.disableClickPropagation(div); // evita que o clique feche o popup
    div.querySelector(".marcar").addEventListener("click", () => alternarVisita(it));
    return div;
  }

  function alternarVisita(it) {
    const v = visitas[it.id];
    let fila = ler(K_FILA, []);
    if (v) {
      if (!confirm(`Desmarcar a visita de ${it.produtor}?`)) return;
      const naFila = fila.find((a) => a.tipo === "marcar" && a.client_id === v.client_id);
      if (naFila) fila = fila.filter((a) => a !== naFila); // nem chegou a ser enviada
      else fila.push({ tipo: "desmarcar", id: v.id, client_id: v.client_id, propriedade_id: it.id, quando: new Date().toISOString() });
      delete visitas[it.id];
    } else {
      const a = { tipo: "marcar", client_id: uuid(), propriedade_id: it.id, visitada_em: new Date().toISOString() };
      fila.push(a);
      visitas[it.id] = { client_id: a.client_id, visitada_em: a.visitada_em, usuario_email: usuario.email, pendente: true };
    }
    gravar(K_FILA, fila);
    gravar(K_VIS, visitas);
    marcadores[it.id].setPopupContent(popup(it));
    atualizar();
    enviarFila();
  }

  function selecionar(id) {
    const ant = selecionado;
    selecionado = id;
    [ant, id].forEach((x) => { if (x && marcadores[x]) marcadores[x].setIcon(icone(itens.find((i) => i.id === x))); });
  }

  // ---------- Lista ----------
  function atualizar(deFora) {
    const feitas = itens.filter((i) => visitas[i.id]).length;
    $("#progresso").textContent = `${feitas} de ${itens.length} visitadas`;
    $("#barraFill").style.width = (itens.length ? (100 * feitas) / itens.length : 0) + "%";
    itens.forEach((i) => marcadores[i.id] && marcadores[i.id].setIcon(icone(i)));
    // se a mudança veio de outro técnico, atualiza o popup que estiver aberto
    if (deFora && selecionado && marcadores[selecionado]?.isPopupOpen()) {
      marcadores[selecionado].setPopupContent(popup(itens.find((i) => i.id === selecionado)));
    }
    status();

    const q = norm($("#busca").value);
    const lista = itens.filter((i) => {
      if (filtro === "pendentes" && visitas[i.id]) return false;
      if (filtro === "visitadas" && !visitas[i.id]) return false;
      return !q || norm(`${i.n} ${i.produtor} ${i.propriedade} ${i.endereco} ${i.distrito}`).includes(q);
    });
    $("#lista").innerHTML = lista.length
      ? lista.map((i) => `
        <li data-id="${esc(i.id)}" class="${visitas[i.id] ? "ok" : ""}">
          <span class="num">${i.n}</span>
          <span class="info"><b>${esc(i.produtor)}</b><small>${visitas[i.id] ? "✔ " + esc(nome(visitas[i.id].usuario_email)) + " · " : ""}${esc(i.propriedade)} · ${esc(i.endereco)}</small></span>
        </li>`).join("")
      : '<li class="vazio">Nenhuma propriedade.</li>';
  }

  $("#lista").addEventListener("click", (e) => {
    const li = e.target.closest("li[data-id]");
    if (!li) return;
    const m = marcadores[li.dataset.id];
    if (window.innerWidth <= 700) document.body.classList.remove("painel-aberto");
    mapa.flyTo(m.getLatLng(), Math.max(mapa.getZoom(), 15), { duration: 0.6 });
    setTimeout(() => m.openPopup(), 650);
  });

  $("#busca").addEventListener("input", () => atualizar());
  document.querySelectorAll(".filtros button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".filtros button").forEach((x) => x.classList.toggle("ativo", x === b));
    filtro = b.dataset.f;
    atualizar();
  }));

  $("#btnLista").addEventListener("click", () => {
    document.body.classList.toggle("painel-aberto");
    setTimeout(() => mapa && mapa.invalidateSize(), 300);
  });

  // ---------- Relatório CSV (abre no Excel) ----------
  $("#btnExportar").addEventListener("click", () => {
    const cel = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const linhas = [["Nº", "Produtor", "Propriedade", "Distrito", "Telefone", "Situação", "Visitada em", "Visitada por"].map(cel).join(";")];
    itens.forEach((i) => {
      const v = visitas[i.id];
      linhas.push([i.n, i.produtor, i.propriedade, i.distrito, foneFmt(i.fone), v ? "Visitada" : "Pendente",
        v ? dataFmt(v.visitada_em) : "", v ? v.usuario_email : ""].map(cel).join(";"));
    });
    const blob = new Blob(["﻿" + linhas.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `visitas-cacau-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $("#btnSair").addEventListener("click", async () => {
    if (ler(K_FILA, []).length && !confirm("Há visitas ainda não enviadas (sem sinal). Se sair agora, elas serão perdidas. Sair mesmo assim?")) return;
    if (!confirm("Sair da sua conta neste aparelho?")) return;
    [K_PROPS, K_VIS, K_FILA].forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
    await sb.auth.signOut();
    location.reload();
  });

  // ---------- Minha localização ----------
  $("#btnLocal").addEventListener("click", () => {
    if (!navigator.geolocation) return alert("Localização não disponível neste aparelho.");
    navigator.geolocation.getCurrentPosition((p) => {
      const ll = [p.coords.latitude, p.coords.longitude];
      if (!marcadorVoce) marcadorVoce = L.marker(ll, { icon: L.divIcon({ className: "", html: '<div class="voce"></div>', iconSize: [16, 16] }), zIndexOffset: 1000 }).addTo(mapa).bindTooltip("Você está aqui");
      else marcadorVoce.setLatLng(ll);
      mapa.flyTo(ll, Math.max(mapa.getZoom(), 14));
    }, () => alert("Não foi possível obter sua localização. Verifique se o GPS e a permissão estão ativos."), { enableHighAccuracy: true, timeout: 15000 });
  });

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
})();
