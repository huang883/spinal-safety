import {test} from 'node:test'
import assert from 'node:assert/strict'
import { reportMetrics, reportChanges, suggestionLines } from '../src/report-format'
const A={head_forward_angle:9.6,shoulder_level_diff:2.14,spine_curvature:null,pelvis_tilt:12.48}
const B={head_forward_angle:12.1,shoulder_level_diff:1.28,spine_curvature:null,pelvis_tilt:0}
test('report legacy precision, units, ordered categories and null values',()=>{
 assert.deepEqual(reportMetrics(A).map(x=>[x.key,x.value,x.unit,x.status]),[
  ['head_forward_angle',10,'°','good'],['shoulder_level_diff',2.1,'cm','warning'],['pelvis_tilt',12,'°','warning']
 ])
 assert.equal(reportMetrics(B).at(-1)?.value,0)
 assert.deepEqual(reportChanges(A,[A,B]).map(x=>[x.before,x.after]),[[12,10],[1.3,2.1]])
 assert.deepEqual(reportChanges(A,[B]),[])
})
test('display advice normalization and empty fallback',()=>{
 assert.deepEqual(suggestionLines('一。 -二\n\n三'),['一。','-二。','三'])
 assert.equal(suggestionLines(null).length,4)
})
