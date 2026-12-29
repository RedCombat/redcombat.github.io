/**
 * Timestamped audit log recording every auto-fix and human review click.
 * Never logs raw sensitive file contents — only field labels, concise diffs, and actions.
 */

export function formatTimeStamp(date = new Date()) {
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export function createLogEntry({
  itemRef = '',
  who = 'Auto-Clean',
  field = 'Status',
  before = '',
  after = '',
  note = '',
  time = formatTimeStamp()
}) {
  return {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    time,
    itemRef: String(itemRef),
    who,
    field,
    before: before === '' || before === null || before === undefined ? '(blank)' : String(before),
    after: after === '' || after === null || after === undefined ? '(blank)' : String(after),
    note
  };
}

export function appendLog(logArray, entry) {
  return [createLogEntry(entry), ...logArray];
}
