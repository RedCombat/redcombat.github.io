/**
 * Builds an editable, plain-English "Missing Items" email draft.
 * Dynamically updates whenever the agent marks items Verified, Needs Client Signature,
 * Held Back, or Not Needed. NEVER auto-sends anything.
 */

export function buildMissingItemsEmail({
  documents = [],
  propertyLabel = 'the property packet',
  recipientName = 'there',
  senderName = 'Your Transaction Coordinator'
} = {}) {
  const missingDocs = [];
  const needsSignature = [];
  const needsLook = [];
  const heldBack = [];

  documents.forEach((doc) => {
    if (doc.status === 'green' || doc.status === 'skipped' || doc.sensitiveBlocked || doc.fileError) return;

    const firstFlag = doc.flags && doc.flags[0];
    const flagTitle = firstFlag ? firstFlag.title : doc.summary || 'Needs review';
    const locationNote =
      firstFlag && firstFlag.location && firstFlag.location !== 'Packet Checklist'
        ? ` (${firstFlag.location})`
        : '';

    if (doc.isMissingChecklistDoc) {
      const note =
        doc.humanDecision === 'request-doc'
          ? 'requested — please send a copy'
          : 'missing from the packet upload';
      missingDocs.push(`- ${doc.detectedDocLabel || doc.checklistLabel} — ${note}`);
    } else if (doc.humanDecision === 'needs-signature') {
      needsSignature.push(`- ${doc.fileName}: ${flagTitle}${locationNote} — needs client signature/initials`);
    } else if (doc.status === 'amber') {
      needsLook.push(`- ${doc.fileName}: ${flagTitle}${locationNote} — please confirm or resend signed page`);
    } else if (doc.status === 'red') {
      heldBack.push(`- ${doc.fileName}: ${flagTitle}${locationNote}`);
    }
  });

  const totalActionItems =
    missingDocs.length + needsSignature.length + needsLook.length + heldBack.length;

  if (totalActionItems === 0) {
    return {
      subject: `Ready to Proceed: ${propertyLabel}`,
      itemCount: 0,
      body: [
        `Hi ${recipientName},`,
        '',
        `Good news — our pre-flight check on ${propertyLabel} looks complete. No missing documents or blank signature spots are currently flagged.`,
        '',
        `Please do one quick final review before submitting to your brokerage compliance system.`,
        '',
        `Best regards,`,
        senderName
      ].join('\n')
    };
  }

  const lines = [
    `Hi ${recipientName},`,
    '',
    `I ran a quick pre-flight check on ${propertyLabel} before submitting everything. We're almost ready — just a few quick items below:`,
    ''
  ];

  if (missingDocs.length > 0) {
    lines.push('Missing Documents:');
    lines.push(...missingDocs);
    lines.push('');
  }

  if (needsSignature.length > 0) {
    lines.push('Needs Client Signature / Initials:');
    lines.push(...needsSignature);
    lines.push('');
  }

  if (heldBack.length > 0) {
    lines.push('Held Back Until Updated:');
    lines.push(...heldBack);
    lines.push('');
  }

  if (needsLook.length > 0) {
    lines.push('Quick Visual Confirmation Needed:');
    lines.push(...needsLook);
    lines.push('');
  }

  lines.push(
    'Once those are updated and sent back, we can finish the check and move everything into the brokerage system.',
    '',
    'Thank you!',
    senderName
  );

  return {
    subject: `Quick Items Needed (${totalActionItems}): ${propertyLabel}`,
    itemCount: totalActionItems,
    body: lines.join('\n')
  };
}

/**
 * Builds a short, plain-English 2–4 sentence SMS follow-up draft listing ONLY
 * currently unresolved Amber/Red items. NEVER auto-sends anything.
 */
export function buildMissingItemsSms({
  documents = [],
  propertyLabel = 'the property packet'
} = {}) {
  const items = [];

  documents.forEach((doc) => {
    if (doc.status === 'green' || doc.status === 'skipped' || doc.sensitiveBlocked || doc.fileError) return;

    const firstFlag = doc.flags && doc.flags[0];
    const flagTitle = firstFlag ? firstFlag.title : doc.summary || 'needs review';

    if (doc.isMissingChecklistDoc) {
      items.push(`missing ${doc.checklistLabel || doc.detectedDocLabel}`);
    } else if (doc.humanDecision === 'needs-signature') {
      items.push(`signature/initials needed on ${doc.fileName} (${flagTitle})`);
    } else if (doc.status === 'amber') {
      items.push(`please check ${doc.fileName} (${flagTitle})`);
    } else if (doc.status === 'red') {
      items.push(`${doc.fileName} (${flagTitle})`);
    }
  });

  if (items.length === 0) {
    return {
      itemCount: 0,
      text: `Good news — the pre-flight check on ${propertyLabel} looks complete with no missing docs or blank signature spots flagged. Just do one quick final glance before submitting. Thanks!`
    };
  }

  const listText =
    items.length === 1
      ? items[0]
      : items.length === 2
      ? `${items[0]} and ${items[1]}`
      : `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;

  return {
    itemCount: items.length,
    text: `Quick update on ${propertyLabel} — I spotted ${items.length} item${items.length === 1 ? '' : 's'} to wrap up before we submit: ${listText}. Please send the updated copy or let me know once signed. Thanks!`
  };
}
