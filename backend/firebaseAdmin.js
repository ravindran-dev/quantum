const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const fs = require('fs');
const path = require('path');

function resolveServiceAccountPath() {
  const candidates = [
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH,
    path.join(__dirname, 'serviceAccountKey.json'),
    process.resourcesPath ? path.join(process.resourcesPath, 'backend', 'serviceAccountKey.json') : null,
    process.env.QUANTUM_DATA_DIR ? path.join(process.env.QUANTUM_DATA_DIR, 'serviceAccountKey.json') : null
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return path.join(__dirname, 'serviceAccountKey.json');
}

const serviceAccountPath = resolveServiceAccountPath();

let app;
let db;
let adminAuth;

try {
  if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));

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

module.exports = { 
  admin: { 
    auth: () => adminAuth,
    firestore: { FieldValue }
  }, 
  db,
  FieldValue
};
