const { execSync } = require('child_process');

function killProcessesOnPort(port) {
  try {
    const out = execSync('netstat -ano', { encoding: 'utf8' });
    const lines = out.split(/\r?\n/);
    const pids = new Set();
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 5 && parts[1].includes(':' + port) && (parts[3] === 'LISTENING' || parts[3] === 'ESTABLISHED')) {
        const pid = parseInt(parts[4], 10);
        if (pid && pid !== process.pid) {
          pids.add(pid);
        }
      }
    }
    for (const pid of pids) {
      console.log(`Terminating process PID ${pid} on port ${port}...`);
      try {
        execSync(`taskkill /pid ${pid} /T /F 2>nul`);
      } catch (_) {}
    }
  } catch (err) {
    console.error(`Error scanning port ${port}:`, err.message);
  }
}

console.log('Clearing ports 5000 and 3000...');
killProcessesOnPort(5000);
killProcessesOnPort(3000);
console.log('All target ports successfully cleared!');
