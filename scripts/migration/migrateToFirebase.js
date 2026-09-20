const Database = require('better-sqlite3');
const path = require('path');
const { admin, db } = require('./firebaseAdmin');

const dbPath = path.join(__dirname, 'quantum_compiler.db');
const sqlite = new Database(dbPath, { fileMustExist: true });

async function migrateData() {
  console.log('Starting migration from SQLite to Firebase...');

  // 1. Migrate Users to Firebase Auth
  console.log('Migrating Users...');
  const users = sqlite.prepare('SELECT * FROM users').all();
  
  const firebaseUsers = users.map(user => ({
    uid: user.id.toString(), // Using SQLite ID as Firebase UID, or could use email hash
    email: user.email,
    displayName: user.name,
    passwordHash: Buffer.from(user.password, 'hex'), // Password was hashed with sha256 hex
  }));

  if (firebaseUsers.length > 0) {
    try {
      // Import users to Firebase Auth with SHA256 algorithm
      const importResult = await admin.auth().importUsers(firebaseUsers, {
        hash: {
          algorithm: 'SHA256',
        }
      });
      console.log(`Successfully imported ${importResult.successCount} users.`);
      if (importResult.failureCount > 0) {
        console.error(`Failed to import ${importResult.failureCount} users.`, importResult.errors);
      }
    } catch (error) {
      console.error('Error importing users to Firebase Auth:', error);
    }
  }

  // 2. Migrate User Profiles to Firestore
  console.log('Migrating User Profiles...');
  const batchProfiles = db.batch();
  users.forEach(user => {
    const profileRef = db.collection('users').doc(user.id.toString()).collection('profile').doc('data');
    batchProfiles.set(profileRef, {
      email: user.email,
      name: user.name,
      bio: user.bio,
      createdAt: user.created_at,
      updatedAt: user.updated_at
    });
  });
  await batchProfiles.commit();

  // Create mapping from email to UID for relation migration
  const emailToUid = {};
  users.forEach(u => emailToUid[u.email] = u.id.toString());

  // 3. Migrate Projects
  console.log('Migrating Projects...');
  const projects = sqlite.prepare('SELECT * FROM projects').all();
  const batchProjects = db.batch();
  projects.forEach(project => {
    const uid = emailToUid[project.user_email];
    if (uid) {
      const projectRef = db.collection('users').doc(uid).collection('projects').doc(project.id.toString());
      batchProjects.set(projectRef, {
        name: project.name,
        createdAt: project.created_at,
        updatedAt: project.updated_at
      });
    }
  });
  await batchProjects.commit();

  // 4. Migrate Project Files
  console.log('Migrating Project Files...');
  const files = sqlite.prepare('SELECT * FROM project_files').all();
  const batchFiles = db.batch();
  let fileOps = 0;
  for (const file of files) {
    const uid = emailToUid[file.email];
    if (uid) {
      // Find the project ID for this user. Since SQLite projects are just a flat list and project_files 
      // doesn't link to project_id directly, we will place them in a default "migrated" project or the user's first project.
      const userProjects = projects.filter(p => p.user_email === file.email);
      const projectId = userProjects.length > 0 ? userProjects[0].id.toString() : 'default';
      
      const fileRef = db.collection('users').doc(uid).collection('projects').doc(projectId).collection('files').doc(file.id.toString());
      batchFiles.set(fileRef, {
        filename: file.filename,
        language: file.language,
        content: file.content,
        folder: file.folder,
        updatedAt: file.updated_at
      });
      fileOps++;
      if (fileOps === 500) {
        await batchFiles.commit();
        fileOps = 0;
      }
    }
  }
  if (fileOps > 0) await batchFiles.commit();

  // 5. Migrate Code History
  console.log('Migrating Code History...');
  const history = sqlite.prepare('SELECT * FROM code_history').all();
  const batchHistory = db.batch();
  let historyOps = 0;
  for (const hist of history) {
    const uid = emailToUid[hist.email];
    if (uid) {
      const userProjects = projects.filter(p => p.user_email === hist.email);
      const projectId = userProjects.length > 0 ? userProjects[0].id.toString() : 'default';

      const historyRef = db.collection('users').doc(uid).collection('projects').doc(projectId).collection('history').doc(hist.id.toString());
      batchHistory.set(historyRef, {
        filename: hist.filename,
        language: hist.language,
        code: hist.code,
        input: hist.input,
        output: hist.output,
        message: hist.message,
        status: hist.status,
        executionTimeMs: hist.execution_time_ms,
        createdAt: hist.created_at
      });
      historyOps++;
      if (historyOps === 500) {
        await batchHistory.commit();
        historyOps = 0;
      }
    }
  }
  if (historyOps > 0) await batchHistory.commit();

  console.log('Migration Completed Successfully.');
  process.exit(0);
}

migrateData().catch(console.error);
