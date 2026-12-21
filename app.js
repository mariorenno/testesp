const DATA_URL = './data.json';

const money = (value) =>
  'R$ ' +
  new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value);

const cents = (value) => Math.round((Number(value) || 0) * 100);

const pctLabel = (hundredths) =>
  (hundredths / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }) + '%';

const escapeHtml = (str = '') =>
  String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const summaryEl = document.getElementById('ordersExecutiveSummary');
const kpisEl = document.getElementById('kpis');
const metaInfoEl = document.getElementById('metaInfo');
const tableBodyEl = document.getElementById('detailsTableBody');
const searchInputEl = document.getElementById('searchSolicitacao');

let currentRows = [];
let lastDataVersion = '';
let executiveHasRendered = false;
let executiveRefreshInFlight = false;

function renderError() {
  summaryEl.innerHTML =
    '<div class="ob-error">Não foi possível carregar os indicadores da Visão Executiva. Os valores não foram substituídos por números antigos.</div>';
}

function renderExecutiveSummary(payload) {
  const datasets = Array.isArray(payload?.datasets) ? payload.datasets : [];
  const get = (id) => datasets.find((d) => d.id === id);

  const ordens = get('ordens_bancarias');
  const diarias = get('diarias_pagas');
  const publicacoes = get('publicacoes_pagas');

  if (!ordens || !Array.isArray(ordens.rows) || !diarias || !publicacoes) {
    renderError();
    return false;
  }

  const total = cents(ordens.total);
  if (total <= 0) {
    renderError();
    return false;
  }

  const bolsistasRows = ordens.rows.filter((row) =>
    /bols/i.test(String(row.observacao || '') + ' ' + String(row.favorecido || ''))
  );
  const bolsistas = bolsistasRows.reduce((sum, row) => sum + cents(row.valor), 0);
  const diariasValue = cents(diarias.total);
  const publicacoesValue = cents(publicacoes.total);
  const remainder = total - bolsistas - diariasValue - publicacoesValue;

  if (remainder < 0) {
    renderError();
    return false;
  }

  const parts = [bolsistas, diariasValue, publicacoesValue];
  const partPcts = parts.map((value) => Math.round((value * 10000) / total));
  const remainderPct = 10000 - partPcts.reduce((sum, value) => sum + value, 0);
  const totalValue = total / 100;

  const categories = [
    { name: 'Bolsistas Pagos', value: bolsistas, pct: partPcts[0], color: '#3985C6' },
    { name: 'Diárias Pagas', value: diariasValue, pct: partPcts[1], color: '#D69A38' },
    { name: 'Publicações Pagas', value: publicacoesValue, pct: partPcts[2], color: '#398780' }
  ];

  summaryEl.innerHTML = `
    <div class="ob-total">
      <div class="ob-eyebrow">Ordens Bancárias Consolidadas</div>
      <div class="ob-total-value">${money(totalValue)}</div>
      <div class="ob-total-meta">
        <span>Total de ordens bancárias pagas</span>
        <span class="ob-percent">100,00%</span>
      </div>
      <div class="ob-track" aria-label="100% do total"><span></span></div>
    </div>

    <div class="ob-section-title">Composição das ordens bancárias pagas</div>

    <div class="ob-category-grid">
      ${categories
        .map(
          (item) => `
        <article class="ob-category">
          <div class="ob-category-top">
            <span class="ob-category-name">${escapeHtml(item.name)}</span>
            <span class="ob-percent">${pctLabel(item.pct)}</span>
          </div>
          <div class="ob-category-value">${money(item.value / 100)}</div>
          <div class="ob-category-track">
            <span style="width:${(item.pct / 100).toFixed(2)}%;background:${item.color}"></span>
          </div>
        </article>`
        )
        .join('')}
    </div>

    <div class="ob-remainder">
      <span>Demais ordens bancárias</span>
      <strong>${pctLabel(remainderPct)} · ${money(remainder / 100)}</strong>
    </div>
  `;

  summaryEl.dataset.sourceUpdatedAt = String(payload.source_updated_at || '');
  summaryEl.dataset.generatedAt = String(payload.generated_at || '');

  if (payload.generated_at || payload.source_updated_at) {
    metaInfoEl.textContent = `Atualizado em: ${payload.source_updated_at || payload.generated_at}`;
  } else {
    metaInfoEl.textContent = 'Base conectada';
  }

  return true;
}

function renderExtraKpis(payload) {
  const extraKpis = Array.isArray(payload?.extra_kpis) ? payload.extra_kpis : [];
  if (!extraKpis.length) {
    kpisEl.innerHTML = '';
    return;
  }

  kpisEl.innerHTML = extraKpis
    .map(
      (kpi) => `
      <article class="kpi">
        <div class="label">${escapeHtml(kpi.label)}</div>
        <div class="value">${typeof kpi.value === 'number' ? money(kpi.value) : escapeHtml(kpi.value)}</div>
        ${kpi.hint ? `<div class="hint">${escapeHtml(kpi.hint)}</div>` : ''}
      </article>`
    )
    .join('');
}

function renderTable(filterText = '') {
  const query = filterText.trim().toLowerCase();
  const filtered = query
    ? currentRows.filter((row) =>
        String(row.numero_solicitacao || row.ne || '').toLowerCase().includes(query)
      )
    : currentRows;

  if (!filtered.length) {
    tableBodyEl.innerHTML =
      '<tr><td colspan="3" class="empty-cell">Nenhum registro encontrado.</td></tr>';
    return;
  }

  tableBodyEl.innerHTML = filtered
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(row.numero_solicitacao || row.ne || '-')}</td>
        <td>${escapeHtml(row.favorecido || row.observacao || '-')}</td>
        <td class="num">${money(Number(row.valor) || 0)}</td>
      </tr>`
    )
    .join('');
}

async function refreshExecutiveSummary() {
  if (executiveRefreshInFlight) return;
  executiveRefreshInFlight = true;

  try {
    const response = await fetch(`${DATA_URL}?ts=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const payload = await response.json();
    const version = JSON.stringify({
      generated_at: payload.generated_at || '',
      datasets: (payload.datasets || []).map((item) => ({
        id: item.id,
        total: item.total,
        rows: item.rows?.length
      }))
    });

    if (version !== lastDataVersion) {
      const ok = renderExecutiveSummary(payload);
      if (ok) {
        renderExtraKpis(payload);
        const datasets = Array.isArray(payload?.datasets) ? payload.datasets : [];
        const repasses = datasets.find((d) => d.id === 'repasses') || datasets.find((d) => d.id === 'ordens_bancarias');
        currentRows = Array.isArray(repasses?.rows) ? repasses.rows : [];
        renderTable(searchInputEl.value);

        lastDataVersion = version;
        executiveHasRendered = true;
      }
    }
  } catch (error) {
    console.error('Falha ao atualizar Visão Executiva a partir do data.json', error);
    if (!executiveHasRendered) {
      renderError();
      metaInfoEl.textContent = 'Erro ao carregar dados';
    }
  } finally {
    executiveRefreshInFlight = false;
  }
}

searchInputEl.addEventListener('input', (e) => renderTable(e.target.value));

refreshExecutiveSummary();
setInterval(refreshExecutiveSummary, 60000);
window.addEventListener('focus', refreshExecutiveSummary);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshExecutiveSummary();
});
