import test from 'node:test';
import assert from 'node:assert/strict';
import {queueResult} from './social-queue.js';
import fr from '../lib/fr.js';

test('legacy failures display concise French status without changing stored results',()=>{
  const original={status:'submitted',note:'Instagram accepted Reel ID 18136281859897012; verify on the account.',deletion:{status:'failed',note:'Official API rejected request (HTTP 400, code 100, subcode 33).'}};
  const ig=queueResult('instagram',original);
  assert.equal(ig.status,'submitted');
  assert.equal(fr[ig.summary],'Supprimez le contenu sur Instagram, puis confirmez ici.');
  assert.ok(ig.details.some(note=>note.includes('HTTP 400')));
  assert.equal(original.deletion.status,'failed');
  const youtube=queueResult('youtube',{status:'submitted',deletion:{status:'failed',note:'YouTube could not verify this video belongs to the approved channel.'}});
  assert.equal(youtube.status,'needs_action');
  assert.ok(fr[youtube.summary]);
  assert.ok(fr[queueResult('facebook',{status:'failed',note:'Official API rejected request (HTTP 401).'}).summary]);
});

test('missing and manually removed videos are not shown as API-deleted',()=>{
  const video={status:'submitted',deletion:{status:'not_found'}};
  assert.equal(queueResult('youtube',video).status,'not_found');
  assert.equal(queueResult('youtube',{...video,verification:{status:'available'}}).status,'submitted');
  assert.equal(queueResult('youtube',{...video,deletion:{status:'reported'}}).status,'reported');
  assert.equal(queueResult('facebook',{status:'deleted'}).status,'deleted');
});
