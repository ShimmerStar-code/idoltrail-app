// node scripts/check-ticket-alarms.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const source = readFileSync(new URL('../src/utils/ticketAlarmPlan.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
const { ticketAlarmPlan } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'))
const now = Date.UTC(2027, 2, 2, 10, 0)
const sale = { id: '100', title: '演出', session_name: '上海站', local_minute: '2027-03-02 18:10', sale_at: now / 1000 + 600 }
const later = { ...sale, id: '101', sale_at: sale.sale_at + 3600 }
const rows = ticketAlarmPlan([later, sale, sale], now)
assert.equal(rows.length, 2)
assert.equal(rows[0].at, now + 300000)
assert.equal(rows[1].at - rows[0].at, 3600000)
assert.match(rows[0].body, /上海站.*18:10/)
assert.deepEqual(ticketAlarmPlan([sale], rows[0].at), [])
assert.deepEqual(ticketAlarmPlan([], now), [])
console.log('ticket alarms OK')
