// Frigus MCP · fitting a large Frigus answer into what an assistant can usefully read.
//
// Some Frigus reads are very large: on 45 demo projects /summary is ~220,000 characters, /cashflow ~195,000. Sent whole,
// they would crowd out the conversation or be cut mid-record. Instead:
//   · an answer that fits the budget is returned whole;
//   · a larger one returns an OVERVIEW — every headline figure in full, and each big section as a stub naming its size;
//   · the assistant then asks for one section by its path (`section: "revenue"` or `"revenue.projects"`), and pages
//     through a long list with offset/limit.
// Nothing is summarised, rounded or re-computed: a value is either returned exactly as Frigus sent it, or not returned.

export const DEFAULT_BUDGET = 40_000;
export const DEFAULT_PAGE = 50;
const INLINE = 1_500;   // a section this small is shown in the overview instead of as a stub

const size = (v) => (JSON.stringify(v) ?? '').length;

/** The schema fields that let a tool ask for one section and page through it. */
export const SECTION_PROPS = {
  section: { type: 'string', description: 'Only this part of the answer, by its path from the overview, e.g. "revenue" or "revenue.projects". Leave out for the overview.' },
  offset: { type: 'integer', minimum: 0, description: 'When the section is a list: the first item to return (default 0)' },
  limit: { type: 'integer', minimum: 1, description: `When the section is a list: how many items to return (default ${DEFAULT_PAGE})` },
};

function walk(data, section) {
  let cur = data;
  const parts = String(section).split('.').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const k = parts[i];
    if (cur === null || typeof cur !== 'object') throw new Error(`"${parts.slice(0, i).join('.') || '(top)'}" has no sections.`);
    if (Array.isArray(cur) && /^\d+$/.test(k)) { cur = cur[Number(k)]; continue; }
    if (!Object.prototype.hasOwnProperty.call(cur, k)) {
      throw new Error(`No section "${parts.slice(0, i + 1).join('.')}". Sections here: ${Object.keys(cur).join(', ') || '(none)'}`);
    }
    cur = cur[k];
  }
  return cur;
}

function overview(obj, path) {
  const out = {};
  const big = [];
  for (const [k, v] of Object.entries(obj)) {
    const s = size(v);
    if (v === null || typeof v !== 'object' || s <= INLINE) { out[k] = v; continue; }
    const p = path ? `${path}.${k}` : k;
    out[k] = Array.isArray(v) ? { _section: p, _list_of: v.length, _chars: s } : { _section: p, _keys: Object.keys(v).slice(0, 25), _chars: s };
    big.push(p);
  }
  return { out, big };
}

/**
 * @param {any} data  the Frigus answer
 * @param {{ section?: string, offset?: number, limit?: number, budget?: number }} opts
 */
export function fit(data, { section, offset = 0, limit, budget = DEFAULT_BUDGET } = {}) {
  const target = section ? walk(data, section) : data;
  const where = section || '';
  if (Array.isArray(target)) {
    const total = target.length;
    const n = limit || DEFAULT_PAGE;
    let page = target.slice(offset, offset + n);
    while (page.length > 1 && size(page) > budget) page = page.slice(0, Math.ceil(page.length / 2));
    const next = offset + page.length < total ? offset + page.length : null;
    if (!section && !limit && offset === 0 && page.length === total) return target;
    return { _section: where || '(top)', total, offset, returned: page.length, next_offset: next, items: page,
      ...(next !== null ? { _more: `Call again with offset: ${next} for the next items.` } : {}) };
  }
  if (target === null || typeof target !== 'object' || size(target) <= budget) return target;
  const { out, big } = overview(target, where);
  return {
    _overview: `This answer is large, so its big parts are shown as stubs. Ask for one with section: "<path>" (lists page with offset/limit). Large parts: ${big.join(', ')}`,
    ...out,
  };
}
