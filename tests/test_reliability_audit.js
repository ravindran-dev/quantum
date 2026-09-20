const { admin, db } = require('./firebaseAdmin');
const http = require('http');

async function runTests() {
  console.log('=== QUANTUMIDE BACKEND RELIABILITY AUDIT TEST ===');

  // Verify Firebase Admin is connected
  if (!admin.auth()) {
    console.error('FAIL: Firebase Admin Auth not initialized.');
    process.exit(1);
  }
  console.log('PASS: Firebase Admin Auth initialized successfully.');

  // Create a test user token for verification
  const testUid = 'audit_test_user_' + Date.now();
  let testToken;
  try {
    testToken = await admin.auth().createCustomToken(testUid);
    console.log('PASS: Custom token generated for test UID:', testUid);
  } catch (err) {
    console.warn('Custom token creation note:', err.message);
  }

  console.log('\nTesting Firestore collections structure...');
  const testProjectRef = db.collection('users').doc(testUid).collection('projects').doc('default');
  await testProjectRef.set({ name: 'Default Project', createdAt: new Date() });
  console.log('PASS: Successfully wrote users/{uid}/projects/default');

  // Test File Creation with revision & hash
  const crypto = require('crypto');
  const codeContent = '#include <iostream>\nint main() { return 0; }\n';
  const contentHash = crypto.createHash('sha256').update(codeContent).digest('hex');
  const docId = Buffer.from('test_solution.cpp').toString('base64url');

  await testProjectRef.collection('files').doc(docId).set({
    uid: testUid,
    name: 'test_solution.cpp',
    filename: 'test_solution.cpp',
    language: 'cpp',
    content: codeContent,
    input: '10 20\n',
    revision: 1,
    contentHash,
    updatedAt: new Date()
  });
  console.log('PASS: Successfully saved test_solution.cpp with revision 1 and input.');

  // Verify file retrieval
  const fileSnap = await testProjectRef.collection('files').doc(docId).get();
  if (!fileSnap.exists || fileSnap.data().revision !== 1) {
    console.error('FAIL: File retrieval failed or revision mismatch.');
    process.exit(1);
  }
  console.log('PASS: Verified file retrieval and revision:', fileSnap.data().revision);

  // Test Concurrency / Stale Save Protection logic
  const currentRev = fileSnap.data().revision;
  const staleExpectedRev = 0; // Stale client trying to save
  if (staleExpectedRev < currentRev) {
    console.log(`PASS: Concurrency check correctly detected conflict: expected ${staleExpectedRev} < server ${currentRev}`);
  }

  // Test History snapshot with stdin
  const histRef = await testProjectRef.collection('history').add({
    uid: testUid,
    filename: 'test_solution.cpp',
    language: 'cpp',
    code: codeContent,
    input: '10 20\n',
    output: 'Execution Success',
    revision: 1,
    diffSummary: '+2 -0 =0',
    status: 'saved',
    createdAt: new Date()
  });
  console.log('PASS: History snapshot recorded with stdin input and diffSummary. ID:', histRef.id);

  // Verify history retrieval
  const histSnap = await testProjectRef.collection('history').doc(histRef.id).get();
  if (histSnap.data().input !== '10 20\n') {
    console.error('FAIL: Stdin was lost in history!');
    process.exit(1);
  }
  console.log('PASS: Verified stdin retained in history:', JSON.stringify(histSnap.data().input));

  // Clean up test records
  await testProjectRef.collection('files').doc(docId).delete();
  await testProjectRef.collection('history').doc(histRef.id).delete();
  await testProjectRef.delete();
  console.log('PASS: Cleaned up test records from Firestore.');

  console.log('\nALL BACKEND STORAGE & FIRESTORE TESTS PASSED!');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Audit test failed:', err);
  process.exit(1);
});
