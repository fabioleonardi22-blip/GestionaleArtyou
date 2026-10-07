import {test} from 'node:test';
import assert from 'node:assert/strict';
import {importState} from '../lib/store.js';

test('Invalid imported archives return a 400 error instead of a service failure',()=>{
  const error=assert.throws(()=>importState({users:[]}));
  assert.equal(error.status,400);
});
