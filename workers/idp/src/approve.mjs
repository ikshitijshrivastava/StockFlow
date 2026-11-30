import { checkLines, checkTotals } from './validation.mjs';
// Approval planner. It works out every write for one approval, but writes nothing itself.
// The browser runs the returned operations in ONE Firestore transaction, using the approver's session.
// If any check fails, nothing is written: the planner returns errors and no operations.

export const APPROVER_ROLES = ['admin', 'manager'];
export const MIN_OVERRIDE_REASON = 8;

/**
 * @param {object} input
 * @param {{uid:string, role:string}} input.actor
 * @param {{id:string, type:string, status:string, keyHash:string, businessKey:string}} input.staging
 * @param {{header:object, lines:object[], totals:object}} input.finalApproved reviewer's final draft, money in paise
 * @param {Object<string,string>} [input.overrides] path -> reason, admin only
 * @param {string[]} [input.lowConfidence] paths the reviewer must confirm
 * @param {string[]} [input.confirmed] paths the reviewer confirmed
 * @param {Array<{skuId:string, warehouseId:string, qtyMilli:number}>} input.lines
 * @param {string|null} [input.existingKeyStagingId] staging ID already holding this business key
 * @param {object} input.rawExtracted what the model returned, kept unchanged
 * @param {object} input.finalApproved what the reviewer approved
 * @param {string} [input.linkedPoId] purchase order to link
 * @param {string} input.nowIso
 * @param {string} input.autoId function-free unique ID supplied by the caller
 */
export function planApproval(input) {
  const errors = [];
  const { actor, staging } = input;

  if (!APPROVER_ROLES.includes(actor.role)) errors.push('Only an admin or manager can approve');
  if (staging.status !== 'needs_review') errors.push(`Voucher is "${staging.status}", not ready for approval`);
  if (input.existingKeyStagingId && input.existingKeyStagingId !== staging.id) {
    errors.push(`Duplicate: this voucher is already stored (${input.existingKeyStagingId})`);
  }

  // The math is recomputed here from the final draft, never taken from the caller.
  const fa = input.finalApproved || {};
  const discrepancies = fa.lines && fa.totals && fa.header
    ? [...checkLines(fa.lines, fa.header.gstin || '', String(fa.header.placeOfSupply || '').slice(0, 2)), ...checkTotals(fa.lines, fa.totals)]
    : [{ code: 'DRAFT_INCOMPLETE', path: 'finalApproved', message: 'Draft is incomplete' }];

  const overrides = input.overrides || {};
  for (const d of discrepancies) {
    const reason = (overrides[d.path] || '').trim();
    if (!reason) {
      errors.push(`Math check failed (${d.code}) at ${d.path}: fix the figures or give a reason`);
    } else if (actor.role !== 'admin') {
      errors.push(`Only an admin can override ${d.code} at ${d.path}`);
    } else if (reason.length < MIN_OVERRIDE_REASON) {
      errors.push(`Override reason for ${d.path} is too short`);
    }
  }

  const confirmed = new Set(input.confirmed || []);
  for (const path of input.lowConfidence || []) {
    if (!confirmed.has(path)) errors.push(`Low-confidence field needs checking: ${path}`);
  }

  const lines = input.lines || [];
  if (!lines.length) errors.push('Voucher has no lines to post');
  lines.forEach((l, i) => {
    if (!l.skuId) errors.push(`Line ${i + 1} has no SKU`);
    if (!l.warehouseId) errors.push(`Line ${i + 1} has no warehouse`);
    if (!(l.qtyMilli > 0)) errors.push(`Line ${i + 1} quantity must be above zero`);
  });

  if (errors.length) return { ok: false, errors, ops: [], discrepancies };

  const ops = [];
  const stagingPath = `orgs/${input.orgId}/staging_vouchers/${staging.id}`;

  // 1. Claim the business key. A concurrent approval fails here, so only one copy can be posted.
  ops.push({ op: 'create', path: `orgs/${input.orgId}/voucher_keys/${staging.keyHash}`,
    data: { stagingId: staging.id, businessKey: staging.businessKey, createdAt: input.nowIso } });

  // 2. Mark the voucher approved and store what was approved.
  ops.push({ op: 'update', path: stagingPath,
    data: { status: 'approved', draft: input.finalApproved, approvedBy: actor.uid, approvedAt: input.nowIso, updatedAt: input.nowIso, updatedBy: actor.uid } });

  // 3. Stock in, one movement per line. Quantities are integer milli-units.
  for (const l of lines) {
    ops.push({ op: 'create', path: `orgs/${input.orgId}/stock/${input.autoId}-${l.skuId}-${l.warehouseId}`,
      data: { kind: 'voucher_in', voucherId: staging.id, skuId: l.skuId, warehouseId: l.warehouseId, qtyMilli: l.qtyMilli, at: input.nowIso, by: actor.uid } });
  }

  // 4. Link to a purchase order when one was chosen.
  if (input.linkedPoId) {
    ops.push({ op: 'update', path: `orgs/${input.orgId}/purchases/${input.linkedPoId}`,
      data: { linkedVoucherIds: { arrayUnion: staging.id }, updatedAt: input.nowIso } });
  }

  // 5. Immutable audit record: raw OCR output, final output, and what the reviewer changed.
  ops.push({ op: 'create', path: `orgs/${input.orgId}/audit_logs/${input.autoId}`,
    data: { stagingId: staging.id, action: 'approve', actorUid: actor.uid, actorRole: actor.role,
      rawExtracted: input.rawExtracted, finalApproved: input.finalApproved,
      diff: diffObjects(input.rawExtracted, input.finalApproved), overrides, postedLines: lines.length, createdAt: input.nowIso } });

  // 6. Search index entry for the voucher.
  ops.push({ op: 'set', path: `orgs/${input.orgId}/search_index/${staging.type}__${staging.id}`,
    data: { type: staging.type, id: staging.id, title: input.searchTitle || staging.id, tokens: input.searchTokens || [],
      amount: input.amountPaise ?? null, date: input.voucherDate || null, status: 'approved', updatedAt: input.nowIso } });

  return { ok: true, errors: [], ops, discrepancies };
}

/** Field-level differences between two objects, as dotted paths. */
export function diffObjects(a, b, prefix = '', out = []) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const p = prefix ? `${prefix}.${k}` : k;
    const av = a ? a[k] : undefined, bv = b ? b[k] : undefined;
    if (av && bv && typeof av === 'object' && typeof bv === 'object' && !Array.isArray(av) && !Array.isArray(bv)) {
      diffObjects(av, bv, p, out);
    } else if (JSON.stringify(av) !== JSON.stringify(bv)) {
      out.push({ path: p, from: av === undefined ? null : av, to: bv === undefined ? null : bv });
    }
  }
  return out;
}
