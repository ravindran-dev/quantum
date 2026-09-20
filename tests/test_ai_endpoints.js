async function runTests() {
  console.log('=== TESTING /api/ai/analyze ENDPOINT ===\n');

  // Test 1: C++ Syntax Error (Debug mode)
  console.log('--- Test 1: C++ Syntax Error (Debug mode) ---');
  const cppCode = `#include <iostream>

int main() {
    std::cout << "Hello"
    return 0;
}`;
  const cppRes = await fetch('http://localhost:5000/api/ai/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'debug',
      language: 'cpp',
      code: cppCode,
      errors: 'main.cpp:5:5: error: expected \';\' before \'return\''
    })
  });
  const cppData = await cppRes.json();
  console.log('C++ Status:', cppRes.status);
  console.log('C++ Result Problem:', cppData.result?.problem);
  console.log('C++ Result Solution:', cppData.result?.solution);
  console.log('C++ Result ErrorType:', cppData.result?.errorType);

  // Test 2: Python Division by Zero (Debug mode)
  console.log('\n--- Test 2: Python Division by Zero (Debug mode) ---');
  const pyCode = `def main():
    value = 10
    print(value / 0)

main()`;
  const pyRes = await fetch('http://localhost:5000/api/ai/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'debug',
      language: 'python',
      code: pyCode,
      errors: 'ZeroDivisionError: division by zero'
    })
  });
  const pyData = await pyRes.json();
  console.log('Python Status:', pyRes.status);
  console.log('Python Result Problem:', pyData.result?.problem);
  console.log('Python Result Why:', pyData.result?.why);

  // Test 3: Explain Mode
  console.log('\n--- Test 3: Explain Mode ---');
  const expRes = await fetch('http://localhost:5000/api/ai/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'explain',
      language: 'python',
      code: `def binary_search(arr, target):
    low, high = 0, len(arr) - 1
    while low <= high:
        mid = (low + high) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            low = mid + 1
        else:
            high = mid - 1
    return -1`
    })
  });
  const expData = await expRes.json();
  console.log('Explain Status:', expRes.status);
  console.log('Explain Overview:', expData.result?.overview);
  console.log('Explain TimeComplexity:', expData.result?.timeComplexity);

  // Test 4: Fix Mode
  console.log('\n--- Test 4: Fix Mode ---');
  const fixRes = await fetch('http://localhost:5000/api/ai/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'fix',
      language: 'cpp',
      code: cppCode,
      errors: 'main.cpp:5:5: error: expected \';\' before \'return\''
    })
  });
  const fixData = await fixRes.json();
  console.log('Fix Status:', fixRes.status);
  console.log('Fix Summary:', fixData.result?.summary);
  console.log('Fix SuggestedCode present:', Boolean(fixData.result?.suggestedCode));

  console.log('\n=== ALL BACKEND AI TESTS COMPLETED ===');
}

runTests().catch(err => console.error('Test error:', err));
