const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const fs = require('fs');
const path = require('path');

const serviceAccountPath = path.join(__dirname, 'serviceAccountKey.json');

let app;
let db;
let adminAuth;

try {
  if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = require(serviceAccountPath);
    app = initializeApp({
      credential: cert(serviceAccount)
    });
    console.log('Firebase Admin SDK initialized successfully.');
  } else {
    console.warn('WARNING: serviceAccountKey.json not found. Backend Firebase operations will fail unless GOOGLE_APPLICATION_CREDENTIALS is set.');
    app = initializeApp();
  }
  
  db = getFirestore(app);
  adminAuth = getAuth(app);
} catch (error) {
  console.error('Error initializing Firebase Admin SDK:', error);
}

module.exports = { admin: { auth: () => adminAuth }, db };
