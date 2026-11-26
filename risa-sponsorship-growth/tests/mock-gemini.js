// Mock of the Gemini generateContent API for offline tests. It inspects the conversation,
// requests tools like the real model would, then writes a reply that quotes the tool results.
'use strict';
const http = require('http');
const calls = [];
function plan(userText) {
  const t = userText.toLowerCase();
  if (t.includes('task')) return [{ name: 'get_cash_status', args: { only_outstanding: true } }, { name: 'propose_create_task', args: { title: 'Chase overdue balances', owner_name: 'Riya Kapoor', due_date: '2025-04-12', priority: 'high', reason: 'Overdue receivables' } }];
  if (t.includes('march')) return [{ name: 'get_overview', args: { as_of: '2025-03-01' } }];
  if (t.includes('roi')) return [{ name: 'get_schema', args: {} }];
  return [{ name: 'get_campaign_metrics', args: {} }, { name: 'calculate', args: { expression: '785000+670000+785000' } }, { name: 'query_data', args: { table: 'opportunities', filters: [{ field: 'stage', op: 'eq', value: 'partner_confirmed' }], group_by: ['channel_group'], aggregations: [{ op: 'count' }, { op: 'sum', field: 'confirmed_value_inr' }] } }];
}
const srv = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    const body = JSON.parse(b); calls.push(body);
    const contents = body.contents; const last = contents[contents.length - 1];
    const firstUser = [...contents].reverse().find((c) => c.role === 'user' && c.parts[0].text);
    let parts;
    if (last.parts[0].functionResponse) {
      const results = contents.filter((c) => c.parts.some((p) => p.functionResponse)).flatMap((c) => c.parts.map((p) => p.functionResponse));
      parts = [{ text: 'MOCK ANSWER based on tools: ' + results.map((r) => r.name + '=' + JSON.stringify(r.response.result).slice(0, 2000)).join(' | ') }];
    } else {
      parts = plan(firstUser.parts[0].text).map((c, i) => ({ functionCall: c, thoughtSignature: 'sig' + i }));
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }));
  });
});
module.exports = { srv, calls };
if (require.main === module) srv.listen(process.env.MOCK_PORT || 4555, () => console.log('mock gemini on', process.env.MOCK_PORT || 4555));
