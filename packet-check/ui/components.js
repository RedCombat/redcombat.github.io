/**
 * XSS-safe DOM builders (uses document.createElement & textContent everywhere —
 * zero untrusted innerHTML interpolation).
 */

import { formatCurrency, parseMoney, parseQty } from '../engine/invoiceRules.js';

export function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    Object.keys(attrs).forEach((k) => {
      if (attrs[k] === undefined || attrs[k] === null || attrs[k] === false) return;
      if (k === 'className') {
        node.className = attrs[k];
      } else if (k === 'text') {
        node.textContent = String(attrs[k]);
      } else if (k.startsWith('on') && typeof attrs[k] === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
      } else if (attrs[k] === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(attrs[k]));
      }
    });
  }
  if (children !== undefined && children !== null) {
    const arr = Array.isArray(children) ? children : [children];
    arr.forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      if (typeof c === 'string' || typeof c === 'number') {
        node.appendChild(document.createTextNode(String(c)));
      } else {
        node.appendChild(c);
      }
    });
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * Builds a Review Queue card for a Real Estate Packet document (real or fictional sample).
 */
export function buildPacketDocCard(doc, bucketType, handlers) {
  if (doc.sensitiveBlocked) {
    const blockedCard = el('article', { className: 'review-card red sensitive-blocked-card' });
    blockedCard.appendChild(
      el('div', { className: 'card-top' }, [
        el('div', null, [
          el('h3', { className: 'card-title' }, doc.fileName),
          el('div', { className: 'card-meta', style: 'margin-top:4px;' }, [
            el(
              'span',
              { className: 'badge red' },
              doc.hardBlocked ? 'Blocked — Possible SSN (Masked)' : 'Blocked — Possible Card Pattern (Masked)'
            )
          ])
        ])
      ])
    );
    const flag = doc.flags && doc.flags[0];
    blockedCard.appendChild(
      el('div', { className: 'reason-banner red', role: 'alert' }, [
        flag ? flag.reason : doc.summary
      ])
    );
    blockedCard.appendChild(
      el(
        'p',
        { className: 'action-hint' },
        flag?.actionHint ||
          'Please redact sensitive IDs before checking this file again. Automated pattern checks can miss unusual formats or handwriting.'
      )
    );
    if (flag?.technicalDetails) {
      blockedCard.appendChild(
        el('details', { className: 'tech-details' }, [
          el('summary', null, 'Technical details'),
          el('p', null, flag.technicalDetails)
        ])
      );
    }
    const blockedActions = [
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-red-soft btn-sm',
          onClick: () => handlers.onRemoveDoc && handlers.onRemoveDoc(doc)
        },
        'Remove File'
      )
    ];
    if (doc.softOverrideAllowed && doc.originalFileRef && handlers.onOverrideCardCheck) {
      blockedActions.push(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            onClick: () => handlers.onOverrideCardCheck(doc)
          },
          'Not sensitive — Check anyway (local only)'
        )
      );
    }
    blockedCard.appendChild(el('div', { className: 'card-actions' }, blockedActions));
    return blockedCard;
  }

  const card = el('article', { className: `review-card ${bucketType}` });

  const docTypeLabel = doc.isMissingChecklistDoc
    ? 'Missing Checklist Item'
    : doc.detectedDocLabel || doc.fileType.toUpperCase();

  const decisionBadge = buildDecisionBadge(doc.humanDecision);

  card.appendChild(
    el('div', { className: 'card-top' }, [
      el('div', null, [
        el('h3', { className: 'card-title' }, doc.isMissingChecklistDoc ? doc.detectedDocLabel : doc.fileName),
        el('div', { className: 'card-meta', style: 'margin-top:4px;' }, [
          el('span', { className: `badge ${bucketType}` }, docTypeLabel),
          doc.pageCount > 0 ? el('span', { className: 'badge' }, `${doc.pageCount} page${doc.pageCount === 1 ? '' : 's'}`) : null,
          doc.extractionSource === 'ocr' ? el('span', { className: 'badge amber' }, 'Browser OCR') : null,
          decisionBadge
        ])
      ])
    ])
  );

  // Flags (plain English first, technical details collapsed)
  if (doc.flags && doc.flags.length > 0 && bucketType !== 'skipped') {
    doc.flags.forEach((flag) => {
      const sevClass = bucketType === 'green' ? 'green' : flag.severity || bucketType;
      card.appendChild(
        el(
          'div',
          { className: `reason-banner ${sevClass}` },
          doc.isMissingChecklistDoc
            ? [flag.reason]
            : [el('strong', null, `${flag.title}: `), flag.reason]
        )
      );
      if (flag.actionHint && bucketType !== 'green') {
        card.appendChild(el('p', { className: 'action-hint' }, `Suggested next step: ${flag.actionHint}`));
      }
      if (flag.technicalDetails) {
        card.appendChild(
          el('details', { className: 'tech-details' }, [
            el('summary', null, 'Technical details'),
            el('p', null, flag.technicalDetails)
          ])
        );
      }
    });
  } else if (bucketType === 'green' && doc.summary) {
    card.appendChild(el('p', { className: 'action-hint' }, doc.summary));
  }

  // Clickable thumbnail crop previews (for flattened PDFs, scans, images, & sample crops)
  if (doc.previewCrops && doc.previewCrops.length > 0) {
    const grid = el('div', { className: 'crop-grid' });
    doc.previewCrops.forEach((crop, cropIdx) => {
      if (!crop.dataUrl) return;
      grid.appendChild(
        el('figure', { className: 'crop-figure' }, [
          el(
            'button',
            {
              type: 'button',
              className: 'crop-button',
              'aria-label': `Zoom preview and locate on page: ${crop.label}`,
              onClick: () => handlers.onZoomCrop(crop.dataUrl, crop.label, { docId: doc.id, cropIndex: cropIdx, crop })
            },
            [el('img', { className: 'crop-img', src: crop.dataUrl, alt: crop.label })]
          ),
          el('figcaption', { className: 'crop-caption' }, [
            el('strong', null, crop.label),
            el('span', null, crop.fullPageDataUrl ? `${crop.note || 'Click to view'} • Click for full page` : crop.note || 'Click image to enlarge')
          ])
        ])
      );
    });
    card.appendChild(grid);
  }

  // Before/after auto-fixes (expandable / pills)
  if (doc.autoFixes && doc.autoFixes.length > 0) {
    const diffWrap = el('div', { className: 'diff-list' });
    doc.autoFixes.forEach((fix) => {
      diffWrap.appendChild(
        el('span', { className: 'diff-pill' }, [
          el('strong', null, `${fix.field}:`),
          el('span', { className: 'diff-old' }, fix.before),
          el('span', null, '→'),
          el('span', { className: 'diff-new' }, fix.after)
        ])
      );
    });
    card.appendChild(diffWrap);
  }

  // Optional embedded DOCX table preview
  if (doc.fileType === 'docx' && Array.isArray(doc.rows) && doc.rows.length >= 2) {
    card.appendChild(
      el('details', { className: 'tech-details' }, [
        el('summary', null, `View embedded Word table (${doc.rows.length - 1} rows)`),
        buildMiniMatrixTable(doc.rows)
      ])
    );
  }

  // Action buttons
  const actions = el('div', { className: 'card-actions' });

  if (doc.needsOcrOffer && !doc.ocrCompleted && doc.ocrPageBuffers && doc.ocrPageBuffers.length > 0) {
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-amber-soft btn-sm',
          onClick: () => handlers.onRunOcr(doc)
        },
        'Run Browser OCR (Downloads ~8 MB)'
      )
    );
  }

  if (bucketType === 'amber') {
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-green btn-sm',
          onClick: () => handlers.onSetDocDecision(doc, 'green', 'verified', 'Marked Verified by human reviewer')
        },
        'Verified — Looks Good'
      )
    );
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-red-soft btn-sm',
          onClick: () =>
            handlers.onSetDocDecision(
              doc,
              'red',
              'needs-signature',
              'Flagged as Needs Client Signature (added to email draft)'
            )
        },
        'Needs Client Signature'
      )
    );
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => handlers.onSetDocDecision(doc, 'red', 'held-back', 'Held back for follow-up')
        },
        'Hold Back'
      )
    );
  } else if (bucketType === 'red') {
    if (doc.isMissingChecklistDoc) {
      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-red-soft btn-sm',
            onClick: () =>
              handlers.onSetDocDecision(
                doc,
                'red',
                'request-doc',
                'Marked Request Missing Doc (added to email draft)'
              )
          },
          'Request Missing Doc'
        )
      );
    } else if (!doc.fileError) {
      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-red-soft btn-sm',
            onClick: () =>
              handlers.onSetDocDecision(
                doc,
                'red',
                'needs-signature',
                'Marked Needs Client Signature (updated in email draft)'
              )
          },
          'Needs Client Signature'
        )
      );
    }
    if (!doc.fileError) {
      actions.appendChild(
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn-green btn-sm',
            onClick: () => handlers.onSetDocDecision(doc, 'green', 'verified', 'Confirmed / resolved by human reviewer')
          },
          'Mark Verified / Resolved'
        )
      );
    }
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () =>
            doc.fileError && handlers.onRemoveDoc
              ? handlers.onRemoveDoc(doc)
              : handlers.onSetDocDecision(doc, 'skipped', 'not-needed', 'Marked Not Needed for this packet')
        },
        doc.fileError ? 'Remove File' : 'Not Needed'
      )
    );
  } else if (bucketType === 'green') {
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => handlers.onSetDocDecision(doc, 'amber', null, 'Reopened for another human look')
        },
        'Reopen for Look'
      )
    );
  } else if (bucketType === 'skipped') {
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => handlers.onSetDocDecision(doc, doc.initialStatus || 'red', null, 'Restored to Review Queue')
        },
        'Restore Item'
      )
    );
  }

  // If a spreadsheet was dropped in Real Estate Packet mode, offer a clear switch button
  if (
    ['csv', 'xlsx', 'xls', 'ods'].includes(doc.fileType) &&
    doc.rows &&
    doc.rows.length > 0 &&
    handlers.onSwitchToInvoicesWithRows
  ) {
    actions.appendChild(
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          onClick: () => handlers.onSwitchToInvoicesWithRows(doc)
        },
        'Wrong mode? Check as Spreadsheet instead'
      )
    );
  }

  card.appendChild(actions);
  return card;
}

function buildDecisionBadge(decision) {
  if (!decision) return null;
  const map = {
    verified: { cls: 'green', text: 'Verified by You' },
    'needs-signature': { cls: 'red', text: 'Needs Client Signature' },
    'request-doc': { cls: 'red', text: 'Requested Missing Doc' },
    'held-back': { cls: 'red', text: 'Held Back by You' },
    'not-needed': { cls: '', text: 'Marked Not Needed' }
  };
  const info = map[decision];
  return info ? el('span', { className: `badge ${info.cls}` }, info.text) : null;
}

/**
 * Renders a manual column mapper for spreadsheets whose headers don't match vendor invoices
 * (e.g. weather logs, exports, or custom shop sheets).
 */
export function buildColumnMapperCard(sheetResult, onApplyMapping, onRemoveSheet) {
  const headers = sheetResult.rawHeaders || [];
  const matrix = sheetResult.rawMatrix || [];
  const dataCount = Math.max(0, matrix.length - 1);

  const card = el('div', { className: 'table-card', style: 'margin-bottom:16px;' });
  card.appendChild(
    el('div', { className: 'table-card-header' }, [
      el('div', null, [
        el('h3', { className: 'table-card-title' }, `Column Mapper — ${sheetResult.fileName} (${dataCount} rows)`),
        el('p', { className: 'workspace-sub', style: 'margin:2px 0 0;' }, 'These headers do not look like a standard vendor invoice sheet. Pick which columns map to each field, or leave unused fields blank.')
      ]),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onClick: () => onRemoveSheet && onRemoveSheet(sheetResult.fileName)
        },
        'Remove File'
      )
    ])
  );

  const fields = [
    { key: 'vendor', label: 'Vendor / Station / Source' },
    { key: 'invoice', label: 'Invoice # / ID' },
    { key: 'date', label: 'Date / Timestamp' },
    { key: 'item', label: 'Item / Description / Text' },
    { key: 'qty', label: 'Qty / Count' },
    { key: 'unitPrice', label: 'Unit Price' },
    { key: 'lineTotal', label: 'Line Total / Value' }
  ];

  const selects = {};
  const grid = el('div', { className: 'editor-grid', style: 'padding:14px 16px 0;' });

  fields.forEach((f, defaultIdx) => {
    const sel = el('select', { className: 'mapper-select', 'aria-label': f.label });
    sel.appendChild(el('option', { value: '-1' }, '(Not mapped)'));
    headers.forEach((h, i) => {
      const opt = el('option', { value: String(i) }, h || `Column ${i + 1}`);
      if (i === defaultIdx && i < headers.length) opt.selected = true;
      sel.appendChild(opt);
    });
    selects[f.key] = sel;
    grid.appendChild(el('div', { className: 'editor-field' }, [el('label', null, f.label), sel]));
  });

  const actionRow = el('div', { className: 'card-actions', style: 'padding:10px 16px 14px;' }, [
    el(
      'button',
      {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        onClick: () => {
          const mapping = {};
          fields.forEach((f) => {
            mapping[f.key] = Number(selects[f.key].value);
          });
          onApplyMapping(mapping);
        }
      },
      'Apply Column Mapping'
    )
  ]);

  card.appendChild(grid);
  card.appendChild(actionRow);

  if (matrix.length >= 2) {
    card.appendChild(
      el('details', { className: 'tech-details', style: 'padding:0 16px 14px;' }, [
        el('summary', null, `Preview first ${Math.min(5, dataCount)} raw rows (${headers.length} columns)`),
        buildMiniMatrixTable(matrix.slice(0, 6))
      ])
    );
  }

  return card;
}

function buildMiniMatrixTable(matrix) {
  const wrap = el('div', { className: 'table-scroll', style: 'margin-top:8px;' });
  const tbl = el('table', { style: 'min-width:360px;font-size:0.8rem;' });
  const thead = el('thead');
  thead.appendChild(el('tr', null, matrix[0].map((h) => el('th', null, h || ''))));
  tbl.appendChild(thead);
  const tbody = el('tbody');
  matrix.slice(1, 11).forEach((row) => {
    tbody.appendChild(el('tr', null, row.map((cell) => el('td', null, cell || ''))));
  });
  tbl.appendChild(tbody);
  wrap.appendChild(tbl);
  return wrap;
}

/**
 * Builds a Review Queue card for a Vendor Invoice row (with inline editor & Auto-calc).
 */
export function buildInvoiceRowCard(r, bucketType, isEditing, handlers) {
  const card = el('article', { className: `review-card ${bucketType}` });

  card.appendChild(
    el('div', { className: 'card-top' }, [
      el('div', { className: 'card-meta' }, [
        el('span', { className: 'badge' }, `Row #${r.rowNum}`),
        el('span', { className: 'source-tag' }, r.source)
      ])
    ])
  );

  if ((bucketType === 'amber' || bucketType === 'red') && r.reason) {
    card.appendChild(el('div', { className: `reason-banner ${bucketType}` }, r.reason));
  }

  function fieldBox(label, value, isMissing) {
    return el('div', { className: 'field-box' }, [
      el('div', { className: 'field-label' }, label),
      el('div', { className: `field-value${isMissing ? ' missing' : ''}` }, isMissing ? 'Missing' : value)
    ]);
  }

  card.appendChild(
    el('div', { className: 'fields-grid' }, [
      fieldBox('Vendor', r.vendor, !r.vendor),
      fieldBox('Invoice #', r.invoice, !r.invoice),
      fieldBox('Date', r.date, !r.date),
      fieldBox('Item', r.item, !r.item),
      fieldBox('Qty', r.qty !== null ? String(r.qty) : '', r.qty === null),
      fieldBox('Unit Price', r.unitPrice !== null ? formatCurrency(r.unitPrice) : '', r.unitPrice === null),
      fieldBox('Line Total', r.lineTotal !== null ? formatCurrency(r.lineTotal) : '', r.lineTotal === null)
    ])
  );

  if (r.diffs && r.diffs.length > 0) {
    const diffWrap = el('div', { className: 'diff-list' });
    r.diffs.forEach((d) => {
      diffWrap.appendChild(
        el('span', { className: 'diff-pill' }, [
          el('strong', null, `${d.field}:`),
          el('span', { className: 'diff-old' }, d.before),
          el('span', null, '→'),
          el('span', { className: 'diff-new' }, d.after)
        ])
      );
    });
    card.appendChild(diffWrap);
  }

  if (isEditing) {
    card.appendChild(buildInvoiceEditor(r, handlers));
    return card;
  }

  const actions = el('div', { className: 'card-actions' });
  if (bucketType === 'amber') {
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-green btn-sm', onClick: () => handlers.onUpdateRowStatus(r, 'green', 'Approved as-is by human reviewer') }, 'Approve As-Is')
    );
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onStartEdit(r.id) }, 'Edit & Fix')
    );
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-red-soft btn-sm', onClick: () => handlers.onUpdateRowStatus(r, 'red', 'Manually held back for follow-up') }, 'Hold Back')
    );
  } else if (bucketType === 'red') {
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-primary btn-sm', onClick: () => handlers.onStartEdit(r.id) }, 'Fill In Missing Info')
    );
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onUpdateRowStatus(r, 'skipped', 'Skipped from Clean Final Table') }, 'Skip Row')
    );
  } else if (bucketType === 'green') {
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onStartEdit(r.id) }, 'Edit Row')
    );
  } else if (bucketType === 'skipped') {
    actions.appendChild(
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onUpdateRowStatus(r, 'red', 'Restored to Held Back queue') }, 'Restore Row')
    );
  }
  card.appendChild(actions);
  return card;
}

function buildInvoiceEditor(r, handlers) {
  const box = el('div', { className: 'editor-box' });
  const err = el('div', { className: 'editor-error', role: 'alert' });
  const inputs = {};

  function makeInput(key, label, value, placeholder) {
    const id = `edit-${r.id}-${key}`;
    const inp = el('input', { id, type: 'text', value, placeholder: placeholder || '' });
    inputs[key] = inp;
    return el('div', { className: 'editor-field' }, [el('label', { for: id }, label), inp]);
  }

  const grid = el('div', { className: 'editor-grid' }, [
    makeInput('vendor', 'Vendor *', r.vendor, 'e.g. Alamo Fleet Supply'),
    makeInput('invoice', 'Invoice # *', r.invoice, 'e.g. AF-893'),
    makeInput('date', 'Date (YYYY-MM-DD) *', r.date, '2026-12-11'),
    makeInput('item', 'Item *', r.item, 'Part or service'),
    makeInput('qty', 'Qty *', r.qty !== null ? String(r.qty) : '', 'e.g. 2'),
    makeInput('unitPrice', 'Unit Price *', r.unitPrice !== null ? r.unitPrice.toFixed(2) : '', 'e.g. 29.00'),
    makeInput('lineTotal', 'Line Total *', r.lineTotal !== null ? r.lineTotal.toFixed(2) : '', 'e.g. 58.00')
  ]);

  const autoCalcBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-amber-soft btn-sm',
      onClick: () => {
        const q = parseQty(inputs.qty.value);
        const p = parseMoney(inputs.unitPrice.value);
        if (q === null || p === null) {
          err.textContent = 'Enter valid numbers for Qty and Unit Price first.';
          err.classList.add('show');
          return;
        }
        err.classList.remove('show');
        inputs.lineTotal.value = (q * p).toFixed(2);
      }
    },
    'Auto-calc Total (Qty × Price)'
  );

  const saveBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-green btn-sm',
      onClick: () => {
        const payload = {
          vendor: inputs.vendor.value,
          invoice: inputs.invoice.value,
          date: inputs.date.value,
          item: inputs.item.value,
          qty: inputs.qty.value,
          unitPrice: inputs.unitPrice.value,
          lineTotal: inputs.lineTotal.value
        };
        const errorText = handlers.onSaveEdit(r, payload);
        if (errorText) {
          err.textContent = errorText;
          err.classList.add('show');
        }
      }
    },
    'Save & Mark Ready'
  );

  const cancelBtn = el(
    'button',
    { type: 'button', className: 'btn btn-secondary btn-sm', onClick: () => handlers.onCancelEdit() },
    'Cancel'
  );

  box.appendChild(grid);
  box.appendChild(err);
  box.appendChild(el('div', { className: 'card-actions' }, [autoCalcBtn, saveBtn, cancelBtn]));
  return box;
}
