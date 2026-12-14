/* Visitas Cacau — mapa de propriedades com marcação de visitas.
   Os dados vêm criptografados (dados.enc.json) e são abertos com a senha da equipe.
   As visitas ficam salvas no próprio aparelho (localStorage). */
(() => {
  "use strict";

  const K_SENHA = "vc_senha";
  const K_VISITAS = "vc_visitas";
  const $ = (s) => document.querySelector(s);

  let itens = [];
  let visitas = carregarVisitas();
  let filtro = "todas";
  let mapa, marcadores = {}, selecionado = null, marcadorVoce = null;

  // ---------- Utilidades ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ha = (v) => (v == null ? null : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " ha");
  const foneFmt = (d) => (d && d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : "—");
  const dataFmt = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  function carregarVisitas() {
    try { return JSON.parse(localStorage.getItem(K_VISITAS)) || {}; } catch { return {}; }
  }
  function salvarVisitas() { localStorage.setItem(K_VISITAS, JSON.stringify(visitas)); }

  // ---------- Descriptografia ----------
  async function abrir(senha) {
    const pac = await (await fetch("dados.enc.json", { cache: "no-cache" })).json();
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveKey"]);
    const chave = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64(pac.salt), iterations: pac.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(pac.iv) }, chave, b64(pac.data));
    return JSON.parse(new TextDecoder().decode(claro));
  }

  async function entrar(senha, lembrar) {
    const dados = await abrir(senha); // lança erro se a senha estiver errada
    if (lembrar) localStorage.setItem(K_SENHA, senha); else sessionStorage.setItem(K_SENHA, senha);
    itens = dados.itens;
    $("#titulo").textContent = "Visitas Cacau — " + (dados.titulo || "");
    $("#login").hidden = true;
    iniciarMapa();
  }

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true; btn.textContent = "Abrindo…";
    $("#loginErro").hidden = true;
    try {
      await entrar($("#senha").value, $("#lembrar").checked);
    } catch (err) {
      console.error(err);
      $("#loginErro").hidden = false;
      $("#loginErro").textContent = err.name === "OperationError" ? "Senha incorreta." : "Não foi possível carregar os dados.";
    } finally {
      btn.disabled = false; btn.textContent = "Entrar";
    }
  });

  // ---------- Mapa ----------
  function iniciarMapa() {
    if (mapa) return;
    mapa = L.map("mapa", { zoomControl: false });
    L.control.zoom({ position: "bottomleft" }).addTo(mapa);

    const ruas = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "&copy; OpenStreetMap",
    });
    const satelite = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 19, attribution: "Imagens &copy; Esri",
    });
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
    // legenda acima do botão de localização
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

  function popup(it) {
    const v = visitas[it.id];
    const area = [it.areaSeminal != null && `Seminal ${ha(it.areaSeminal)}`, it.areaClonal != null && `Clonal ${ha(it.areaClonal)}`].filter(Boolean).join(" · ") || "—";
    const rota = `https://www.google.com/maps/dir/?api=1&destination=${it.lat},${it.lon}&travelmode=driving`;
    const msg = encodeURIComponent(`Olá, ${it.produtor.split(" ")[0]}!, Tudo bem? Quem me passou seu contato foi o(a) [Nome de quem indicou].\n
    Meu nome é Mileni, sou aluna de mestrado da UNIR de Cacoal, e estou pesquisando sobre a produção de cacau em São Felipe.\n
    Estou visitando alguns produtores locais para ouvir quem está no dia a dia da lavoura e enriquecer minha dissertação.\n
    A visita seria rápida e sem compromisso comercial.\n
    Podemos combinar um dia da semana que seja bom para você?`);
    const zap = it.fone ? `https://wa.me/55${it.fone}?text=${msg}` : "#";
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
        ${v ? `<div class="quando">✔ Visitada em ${esc(dataFmt(v))}</div>
               <button class="marcar desfazer">Desmarcar visita</button>`
            : `<button class="marcar">✔ Marcar como visitada</button>`}
      </div>`;
    L.DomEvent.disableClickPropagation(div); // evita que o clique feche o popup
    div.querySelector(".marcar").addEventListener("click", () => alternarVisita(it));
    return div;
  }

  function alternarVisita(it) {
    if (visitas[it.id]) {
      if (!confirm(`Desmarcar a visita de ${it.produtor}?`)) return;
      delete visitas[it.id];
    } else {
      visitas[it.id] = new Date().toISOString();
    }
    salvarVisitas();
    const m = marcadores[it.id];
    m.setPopupContent(popup(it));
    atualizar();
  }

  function selecionar(id) {
    const ant = selecionado;
    selecionado = id;
    [ant, id].forEach((x) => { if (x && marcadores[x]) marcadores[x].setIcon(icone(itens.find((i) => i.id === x))); });
  }

  // ---------- Lista ----------
  function atualizar() {
    const feitas = itens.filter((i) => visitas[i.id]).length;
    $("#progresso").textContent = `${feitas} de ${itens.length} visitadas`;
    $("#barraFill").style.width = (itens.length ? (100 * feitas) / itens.length : 0) + "%";
    itens.forEach((i) => marcadores[i.id] && marcadores[i.id].setIcon(icone(i)));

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
          <span class="info"><b>${esc(i.produtor)}</b><small>${esc(i.propriedade)} · ${esc(i.endereco)}</small></span>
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

  $("#busca").addEventListener("input", atualizar);
  document.querySelectorAll(".filtros button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".filtros button").forEach((x) => x.classList.toggle("ativo", x === b));
    filtro = b.dataset.f;
    atualizar();
  }));

  $("#btnLista").addEventListener("click", () => {
    document.body.classList.toggle("painel-aberto");
    setTimeout(() => mapa && mapa.invalidateSize(), 300);
  });

  // ---------- Exportar / importar visitas ----------
  $("#btnExportar").addEventListener("click", () => {
    const dados = itens.filter((i) => visitas[i.id]).map((i) => ({ id: i.id, n: i.n, produtor: i.produtor, propriedade: i.propriedade, visitadaEm: visitas[i.id] }));
    const blob = new Blob([JSON.stringify({ exportadoEm: new Date().toISOString(), visitas: dados }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `visitas-cacau-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $("#arqImportar").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      let n = 0;
      (d.visitas || []).forEach((v) => {
        if (v.id && v.visitadaEm && itens.some((i) => i.id === v.id) && !visitas[v.id]) { visitas[v.id] = v.visitadaEm; n++; }
      });
      salvarVisitas(); atualizar();
      alert(`${n} visita(s) importada(s).`);
    } catch { alert("Arquivo inválido."); }
    e.target.value = "";
  });

  $("#btnSair").addEventListener("click", () => {
    if (!confirm("Sair e esquecer a senha neste aparelho? As visitas marcadas continuam salvas.")) return;
    localStorage.removeItem(K_SENHA); sessionStorage.removeItem(K_SENHA);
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

  // ---------- Início ----------
  const salva = localStorage.getItem(K_SENHA) || sessionStorage.getItem(K_SENHA);
  if (salva) entrar(salva, !!localStorage.getItem(K_SENHA)).catch(() => { localStorage.removeItem(K_SENHA); sessionStorage.removeItem(K_SENHA); });

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
})();
