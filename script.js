/* script.js
   Live Crypto Dashboard using CoinGecko public API
   No API key required.
*/

const API_BASE = "https://api.coingecko.com/api/v3";
const DEFAULT_COINS = ["bitcoin","ethereum","cardano","binancecoin","ripple","dogecoin","litecoin","polkadot","solana","tron"];
const MAX_HISTORY_POINTS = 200; // keep last N price points per coin
const HISTORY_STORAGE_KEY = "cg_price_history_v1";

let fiat = "usd";
let refreshInterval = 15000; // ms
let selectedCoin = "bitcoin";
let coinsList = DEFAULT_COINS.slice();
let priceHistory = {}; // {coinId: [{t:timestamp, price: number}, ...]}
let coinMarketData = []; // latest markets

let mainChart = null;
let sparkChart = null;
let reloadTimer = null;

// --- HTML refs
const coinsListEl = document.getElementById("coinsList");
const lastUpdatedEl = document.getElementById("lastUpdated");
const statusEl = document.getElementById("status");
const coinNameEl = document.getElementById("coinName");
const coinPriceEl = document.getElementById("coinPrice");
const priceChangeEl = document.getElementById("priceChange");
const marketCapEl = document.getElementById("marketCap");
const marketTableBody = document.querySelector("#marketTable tbody");
const fiatSelect = document.getElementById("fiat");
const refreshSelect = document.getElementById("refreshInterval");

// Chart contexts
const mainCtx = document.getElementById("mainChart").getContext("2d");
const sparkCtx = document.getElementById("sparkChart").getContext("2d");

// --- Utilities
function nowISO(){ return new Date().toLocaleString(); }
function setStatus(ok, msg){
  statusEl.textContent = "Status: " + msg;
  statusEl.className = ok ? "status ok" : "status err";
}

// --- Local storage for history
function loadHistory(){
  try{
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if(raw){ priceHistory = JSON.parse(raw); }
    else { priceHistory = {}; }
  } catch(e){ priceHistory = {}; console.warn("history load failed", e); }
}
function saveHistory(){
  try{ localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(priceHistory)); }
  catch(e){ console.warn("history save failed", e); }
}
function pushPricePoint(coin, price){
  if(!priceHistory[coin]) priceHistory[coin] = [];
  priceHistory[coin].push({t: Date.now(), p: price});
  if(priceHistory[coin].length > MAX_HISTORY_POINTS) priceHistory[coin].shift();
  saveHistory();
}

// --- Fetch markets from CoinGecko
async function fetchMarkets(ids = DEFAULT_COINS, vs_currency = fiat){
  // build ids param comma separated
  const idsParam = ids.join(",");
  const url = `${API_BASE}/coins/markets?vs_currency=${vs_currency}&ids=${encodeURIComponent(idsParam)}&order=market_cap_desc&per_page=100&page=1&sparkline=true&price_change_percentage=24h`;
  const resp = await fetch(url);
  if(!resp.ok) throw new Error("CoinGecko API error: " + resp.status);
  return resp.json();
}

// --- Main refresh flow
async function refreshData(){
  try {
    setStatus(true, "fetching...");
    const markets = await fetchMarkets(coinsList, fiat);
    coinMarketData = markets;
    // update last updated
    lastUpdatedEl.textContent = "Last updated: " + nowISO();
    setStatus(true, "connected");

    // update UI elements
    renderCoinsList(markets);
    renderMarketTable(markets);

    // if selected coin present, update metrics + push history + render charts
    const sel = markets.find(m => m.id === selectedCoin) || markets[0];
    if(sel){
      selectedCoin = sel.id;
      coinNameEl.textContent = `${sel.name} (${sel.symbol.toUpperCase()})`;
      coinPriceEl.textContent = `${formatCurrency(sel.current_price)}`;
      priceChangeEl.textContent = `${sel.price_change_percentage_24h !== null ? sel.price_change_percentage_24h.toFixed(2) + "%" : "—"}`;
      marketCapEl.textContent = `Market Cap: ${formatLargeNumber(sel.market_cap)}`;

      // push point and render charts
      pushPricePoint(sel.id, sel.current_price);
      renderMainChart(sel.id);
      renderSparkChart(sel.sparkline_in_7d?.price || null);
    }

  } catch(err){
    console.error("refreshData err", err);
    setStatus(false, "error fetching");
    lastUpdatedEl.textContent = "Last updated: —";
  }
}

// --- Formatting helpers
function formatCurrency(v){
  if(v === null || v === undefined) return "—";
  if(fiat === "usd") return "$" + numberWithCommas(v.toFixed(2));
  if(fiat === "inr") return "₹" + numberWithCommas(v.toFixed(2));
  return numberWithCommas(v.toFixed(2)) + " " + fiat.toUpperCase();
}
function formatLargeNumber(n){
  if(!n) return "—";
  if(n >= 1e12) return (n/1e12).toFixed(2) + "T";
  if(n >= 1e9) return (n/1e9).toFixed(2) + "B";
  if(n >= 1e6) return (n/1e6).toFixed(2) + "M";
  if(n >= 1e3) return (n/1e3).toFixed(2) + "K";
  return n.toString();
}
function numberWithCommas(x){ return x.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

// --- Render coin list in sidebar
function renderCoinsList(markets){
  coinsListEl.innerHTML = "";
  markets.forEach(m => {
    const li = document.createElement("li");
    li.dataset.coin = m.id;
    li.innerHTML = `<span class="coin-name">${m.name}</span><span class="coin-price">${formatCurrency(m.current_price)}</span>`;
    if(m.id === selectedCoin) li.style.background = "rgba(0,185,150,0.06)";
    li.addEventListener("click", () => {
      selectedCoin = m.id;
      // ensure immediate UI update: push last known price point and render charts
      pushPricePoint(m.id, m.current_price);
      renderMainChart(m.id);
      renderSparkChart(m.sparkline_in_7d?.price || null);
      // re-render list to highlight selection
      renderCoinsList(coinMarketData);
    });
    coinsListEl.appendChild(li);
  });
}

// --- Render market table
function renderMarketTable(markets){
  marketTableBody.innerHTML = "";
  markets.slice(0,10).forEach((m, idx) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${idx+1}</td><td>${m.symbol.toUpperCase()} ${m.name}</td><td>${formatCurrency(m.current_price)}</td><td>${m.price_change_percentage_24h !== null ? m.price_change_percentage_24h.toFixed(2) + '%' : '—'}</td>`;
    marketTableBody.appendChild(tr);
  });
}

// --- Chart rendering functions
function renderMainChart(coin){
  const history = (priceHistory[coin] || []).slice();
  const labels = history.map(h => new Date(h.t).toLocaleTimeString());
  const data = history.map(h => h.p);

  if(!mainChart){
    mainChart = new Chart(mainCtx, {
      type: 'line',
      data: { labels, datasets: [{ label: `${coin} price (${fiat.toUpperCase()})`, data, fill:true, tension:0.2 }]},
      options: {
        responsive: true,
        scales: { x:{ display:true }, y:{ beginAtZero:false } },
        plugins:{ legend:{ display:true } }
      }
    });
  } else {
    mainChart.data.labels = labels;
    mainChart.data.datasets[0].data = data;
    mainChart.data.datasets[0].label = `${coin} price (${fiat.toUpperCase()})`;
    mainChart.update();
  }
}

function renderSparkChart(sparkArray){
  // sparkArray is often 7d price sampling from CoinGecko (if available); otherwise use last N from local history
  let labels=[], data=[];
  if(Array.isArray(sparkArray) && sparkArray.length){
    // pick last 60 points to keep it small
    const pts = sparkArray.slice(Math.max(0, sparkArray.length - 60));
    labels = pts.map((_,i) => i);
    data = pts;
  } else {
    const hist = (priceHistory[selectedCoin] || []).slice(-60);
    labels = hist.map((h,i) => i);
    data = hist.map(h=>h.p);
  }

  if(!sparkChart){
    sparkChart = new Chart(sparkCtx, {
      type: 'bar',
      data: { labels, datasets: [{ label: "Sparkline", data, barPercentage:0.9 }]},
      options:{ responsive:true, plugins:{ legend:{display:false}}, scales:{ x:{display:false}, y:{display:false} } }
    });
  } else {
    sparkChart.data.labels = labels;
    sparkChart.data.datasets[0].data = data;
    sparkChart.update();
  }
}

// --- Start/stop polling
function startPolling(){
  if(reloadTimer) clearInterval(reloadTimer);
  reloadTimer = setInterval(refreshData, refreshInterval);
  // trigger an immediate fetch
  refreshData();
}
function stopPolling(){
  if(reloadTimer) clearInterval(reloadTimer);
  reloadTimer = null;
}

// --- Controls handling
fiatSelect.addEventListener("change", (e) => {
  fiat = e.target.value;
  // fetch fresh with new fiat
  refreshData();
});
refreshSelect.addEventListener("change", (e) => {
  const s = parseInt(e.target.value, 10)*1000;
  refreshInterval = s;
  startPolling();
});

// --- Init
function init(){
  loadHistory();
  // ensure default selected coin has a history array
  if(!priceHistory[selectedCoin]) priceHistory[selectedCoin] = [];
  startPolling();
}

// run init on DOMContentLoaded
document.addEventListener("DOMContentLoaded", init);
