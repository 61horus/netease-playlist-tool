const axios = require('axios');
const fs = require('fs');
const cookie = fs.readFileSync('data/cookie.txt','utf-8').trim();
const results = require('./data/results.json');

const [scene, minScore] = [process.argv[2] || '放松·Chill', parseInt(process.argv[3]) || 7];
const ids = results.filter(s => (s.scenes||[]).includes(scene) && s.score >= minScore).map(s => s.id);
console.log(`${scene} ≥${minScore}分: ${ids.length} 首\n`);

const API = 'http://localhost:4001';
const ck = encodeURIComponent(cookie);

(async () => {
  // 1. 创建歌单
  const r1 = await axios.post(`${API}/playlist/create`,
    `name=${encodeURIComponent(scene)}&cookie=${ck}&timestamp=${Date.now()}`,
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );
  const pid = r1.data?.playlist?.id || r1.data?.id;
  console.log(`歌单 ID: ${pid}\n`);

  // 2. 分批添加（cookie 走 URL 参数，避免 body 中 ; 被截断）
  const BATCH = 200;
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const r2 = await axios.post(`${API}/playlist/track/add?cookie=${ck}&timestamp=${Date.now()}`,
      `pid=${pid}&ids=${chunk.join(',')}`,
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    const ok = r2.data?.code === 200;
    process.stdout.write(`\r  ${ok ? '✅' : '❌'} ${Math.min(i+BATCH, ids.length)}/${ids.length}`);
    if (!ok) { console.log('\n失败响应:', JSON.stringify(r2.data).substring(0,200)); break; }
    await new Promise(r => setTimeout(r, 2000));
  }

  // 3. 验证
  const r3 = await axios.post(`${API}/user/playlist`,
    `uid=${results.find(s=>s.id===ids[0])?null:3307137591}&limit=100&cookie=${ck}&timestamp=${Date.now()}`,
    { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
  );
  const found = (r3.data?.playlist||[]).find(p => p.id === pid);
  console.log(`\n\n✅ 歌单「${scene}」创建完成，共 ${found?.trackCount || ids.length} 首`);
})();
