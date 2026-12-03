const axios = require('axios');
const ck = require('fs').readFileSync('data/cookie.txt','utf-8').trim();
const r = require('./data/results.json');

const scene = process.argv[2] || '放松·Chill';
const minScore = parseInt(process.argv[3]) || 7;

const ids = r.filter(s => (s.scenes||[]).includes(scene) && s.score >= minScore).map(s => s.id);
console.log(`场景: ${scene}  ≥${minScore}分: ${ids.length} 首`);

(async () => {
  // 创建歌单
  const body = `name=${encodeURIComponent(scene)}&cookie=${encodeURIComponent(ck)}&timestamp=${Date.now()}`;
  const createRes = await axios.post('http://localhost:4001/playlist/create', body, {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 10000
  });
  const pid = createRes.data?.playlist?.id || createRes.data?.id;
  console.log('歌单 ID:', pid);

  // 分批添加（pid + ids 逗号分隔）
  const BATCH = 300;
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const addBody = `pid=${pid}&ids=${chunk.join(",")}&cookie=${encodeURIComponent(ck)}&timestamp=${Date.now()}`;
    await axios.post('http://localhost:4001/playlist/track/add', addBody, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 30000
    });
    process.stdout.write(`\r  添加 ${Math.min(i + BATCH, ids.length)}/${ids.length}`);
    await new Promise(r => setTimeout(r, 2000));
  }
  console.log('\n✅ 完成！');
})();
