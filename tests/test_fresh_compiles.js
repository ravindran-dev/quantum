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
      timeout: 5000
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
    req.write(data);
    req.end();
  });
}

async function testSimulatedOffline() {
  console.log('--- Testing Offline Compilation & Persistence ---');
  
  // New Python code to test fresh compilation (not in cache)
  const pyCode = `import sys\nprint("Offline Python Execution Test!")\nfor i in range(3):\n    print(f"step {i}")\n`;
  const t0 = Date.now();
  const pyRes = await post('/api/compile', {
    code: pyCode,
    language: 'python',
    input: '',
    filename: 'test_offline_unique.py',
    uid: 'guest'
  });
  console.log(`Python Fresh Compilation (${Date.now() - t0}ms):`, pyRes.data);

  // New C++ code
  const cppCode = `#include <iostream>\nint main() { std::cout << "Fast C++ Offline" << std::endl; return 0; }\n`;
  const t1 = Date.now();
  const cppRes = await post('/api/compile', {
    code: cppCode,
    language: 'cpp',
    input: '',
    filename: 'test_offline_unique.cpp',
    uid: 'guest'
  });
  console.log(`C++ Fresh Compilation (${Date.now() - t1}ms):`, cppRes.data);

  console.log('--- Offline Testing Complete ---');
}

testSimulatedOffline().catch(console.error);
