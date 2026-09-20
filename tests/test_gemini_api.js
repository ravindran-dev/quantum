require('dotenv').config();
const apiKey = process.env.GEMINI_API_KEY;

console.log('Testing Gemini API with key:', apiKey ? apiKey.substring(0, 6) + '...' : 'NONE');

async function testGemini() {
  // Let's test listing models or calling generateContent with gemini-1.5-flash / gemini-2.5-flash / gemini-1.5-pro
  const models = ['gemini-1.5-flash', 'gemini-2.5-flash', 'gemini-1.5-pro'];
  for (const model of models) {
    try {
      console.log(`Trying model: ${model}...`);
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Hello, respond with JSON {"status": "ok"}' }] }],
          generationConfig: { responseMimeType: 'application/json' }
        })
      });
      const data = await res.json();
      if (!res.ok) {
        console.error(`Model ${model} failed (${res.status}):`, JSON.stringify(data));
      } else {
        console.log(`Model ${model} SUCCEEDED! Result:`, data.candidates?.[0]?.content?.parts?.[0]?.text);
        break;
      }
    } catch (err) {
      console.error(`Error testing ${model}:`, err.message);
    }
  }
}

testGemini();
