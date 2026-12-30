// 화면과 상관없는 규칙들: 다운로드 링크 만들기, '자료 확인' 판정
const Logic = {
  // 공유 링크 -> 받기 링크. direct:false 는 바꿀 줄 몰라 원래 링크를 그대로 둔 경우
  makeLink(raw) {
    let u;
    try { u = new URL(String(raw).trim()); } catch { return { error: '링크 주소가 아닙니다. https:// 로 시작하는 주소를 붙여넣어 주세요.' }; }
    if (u.protocol !== 'https:') return { error: 'https:// 로 시작하는 주소만 쓸 수 있습니다.' };
    const h = u.hostname.replace(/^www\./, '');
    if (h === 'drive.google.com' || h === 'drive.usercontent.google.com') {
      if (/\/folders\//.test(u.pathname)) return { error: '폴더 링크입니다. 영상 파일 하나의 링크를 붙여넣어 주세요.' };
      const id = (u.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([\w-]+)/) || [])[1] || u.searchParams.get('id');
      if (!id || !/^[\w-]+$/.test(id)) return { error: '드라이브 파일 링크를 찾지 못했습니다. 파일의 공유 링크를 다시 복사해 주세요.' };
      const q = new URLSearchParams({ id, export: 'download', confirm: 't' });
      const key = u.searchParams.get('resourcekey');
      if (key) q.set('resourcekey', key);
      return { url: 'https://drive.usercontent.google.com/download?' + q, direct: true };
    }
    if (h === 'dropbox.com') { u.searchParams.set('dl', '1'); return { url: u.href, direct: true }; }
    return { url: u.href, direct: false };
  },
  // 줄 첫머리에 '자료 확인'이라고 답했을 때만 참. '자료 확인 불가', '자료 확인 부탁' 등은 제외
  saidSeen(text) {
    return String(text).split(/\n+/).some(line => {
      const s = line.replace(/^[^\p{L}\p{N}]+/u, '');
      const m = s.match(/^자료\s*확인(.*)$/u);
      if (!m) return false;
      const rest = m[1].split(/[.!。\n]/)[0];
      if (/못|불가|실패|없|안\s|않|어렵|필요|부탁|요청|바랍|주세요|예정|\?/.test(rest)) return false;
      return /^($|[^\p{L}\p{N}]|했|완료|함|됨|됐|되었)/u.test(rest);
    });
  }
};
if (typeof module !== 'undefined') module.exports = Logic;
