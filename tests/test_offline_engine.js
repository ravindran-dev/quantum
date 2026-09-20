const http = require('http');

function post(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port: 5000,
      path: path,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      },
      timeout: 8000
    }, (res) => {
      let resData = '';
      res.on('data', chunk => resData += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(resData) });
        } catch (_) {
          resolve({ status: res.statusCode, data: resData });
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });
    req.write(data);
    req.end();
  });
}

function get(path) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: 5000,
      path: path,
      method: 'GET',
      timeout: 8000
    }, (res) => {
      let resData = '';
      res.on('data', chunk => resData += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(resData) });
        } catch (_) {
          resolve({ status: res.statusCode, data: resData });
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });
    req.end();
  });
}

async function runTests() {
  console.log('=== QUANTUMIDE OFFLINE SYSTEM AUDIT ===\\n');

  // 1. Test Health
  const health = await get('/api/health');
  console.log('1. Health Check:', health.data);

  // 2. Test Python Compilation (User code: char_count.py)
  const pythonCode = `s = input()
d = {}
for i in s:
    d[i] = d.get(i, 0) + 1
print(d)
`;
  const t0 = Date.now();
  const pyRes = await post('/api/compile', {
    code: pythonCode,
    language: 'python',
    input: '1 ravi',
    filename: 'char_count.py',
    uid: 'guest'
  });
  console.log(`2. Python Execution (${Date.now() - t0}ms):`, pyRes.data);

  // 3. Test C++ Compilation
  const cppCode = `#include <iostream>
int main() {
    std::cout << "QuantumIDE C++ Offline Success" << std::endl;
    return 0;
}
`;
  const t1 = Date.now();
  const cppRes = await post('/api/compile', {
    code: cppCode,
    language: 'cpp',
    input: '',
    filename: 'test_offline.cpp',
    uid: 'guest'
  });
  console.log(`3. C++ Execution (${Date.now() - t1}ms):`, cppRes.data);

  // 4. Test Java Compilation
  const javaCode = `public class Main {
    public static void main(String[] args) {
        System.out.println("QuantumIDE Java Offline Success");
    }
}
`;
  const t2 = Date.now();
  const javaRes = await post('/api/compile', {
    code: javaCode,
    language: 'java',
    input: '',
    filename: 'Main.java',
    uid: 'guest'
  });
  console.log(`4. Java Execution (${Date.now() - t2}ms):`, javaRes.data);

  // 5. Test JavaScript Execution
  const jsCode = `console.log("QuantumIDE JS Offline Success: " + (2 + 2));`;
  const t3 = Date.now();
  const jsRes = await post('/api/compile', {
    code: jsCode,
    language: 'javascript',
    input: '',
    filename: 'test_offline.js',
    uid: 'guest'
  });
  console.log(`5. JavaScript Execution (${Date.now() - t3}ms):`, jsRes.data);

  // 6. Test File Save (Offline resilience)
  const t4 = Date.now();
  const saveRes = await post('/api/project-files/save', {
    projectId: 'default',
    name: 'char_count.py',
    content: pythonCode,
    revision: 1,
    uid: 'guest'
  });
  console.log(`6. File Save (${Date.now() - t4}ms):`, saveRes.data);

  // 7. Test File Retrieval (Offline fallback to disk)
  const t5 = Date.now();
  const filesRes = await get('/api/project-files/guest/default');
  console.log(`7. File Retrieval (${Date.now() - t5}ms): Status ${filesRes.status}, Files count: ${filesRes.data?.files?.length}`);

  console.log('\\n=== ALL AUDIT CHECKS COMPLETE ===');
}

runTests().catch(err => {
  console.error('Test error:', err);
  process.exit(1);
});
