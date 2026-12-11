import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRetailFee} from '../src/services/merchant-fee.service';

test('retail commission preserves exact integer gross-to-net reconciliation',()=>{
 for(const gross of [1,2,99,100,1250,10000,100000]){
  for(const rate of [0,1,250,850,5000,10000]){
   const result=calculateRetailFee(gross,rate);
   assert.equal(result.grossMinor,gross);
   assert.equal(result.feeMinor+result.netMinor,gross);
   assert.ok(Number.isInteger(result.feeMinor)&&result.feeMinor>=0&&result.netMinor>=0);
  }
 }
 assert.deepEqual(calculateRetailFee(10000,850),{grossMinor:10000,feeMinor:850,netMinor:9150});
 assert.equal(calculateRetailFee(1,5000).feeMinor,1);
 for(const [gross,rate] of [[0,0],[-1,0],[100001,0],[1.5,0],[100,-1],[100,10001],[100,0.5],[NaN,0]])assert.throws(()=>calculateRetailFee(gross,rate));
});
