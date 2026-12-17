/* 사용통계: 횟수·부서명·담당자 코드만 전송한다. 좌표·사진·메모 내용은 보내지 않는다. */
const STAT_URL = 'https://script.google.com/macros/s/AKfycbwFPdjCmK8oZQjhBt9rypvNjLsnPS2xWds1djjv-GyL0r2tLRszNWYGSyFMHPX9oEvDUg/exec';   // ← Apps Script 웹 앱 URL을 따옴표 안에 붙여넣으세요 (비어 있으면 전송하지 않음)
const APP_VER = 'v47';

function statLoad(){try{return JSON.parse(localStorage.getItem('fn_stat'))||{}}catch(e){return {}}}
function statSave(s){try{localStorage.setItem('fn_stat',JSON.stringify(s))}catch(e){}}
function statDay(d){return d.toLocaleDateString('sv-SE')}
function count(k,n=1){
  const s=statLoad(),day=statDay(new Date());
  s.days=s.days||{};s.days[day]=s.days[day]||{};
  s.days[day][k]=(s.days[day][k]||0)+n;
  statSave(s);
}
function statAskDept(){
  const s=statLoad();if(s.code||!STAT_URL)return;
  const dept=(prompt('부서의 정식 명칭을 입력하세요 (예: 토지정보과)\n\n부서명과 사용 횟수는 관리자에게 전송됩니다.')||'')
    .replace(/[^가-힣A-Za-z0-9]/g,'').slice(0,20);
  if(dept.length<2)return;   // 다음 실행 때 다시 묻는다
  s.code=dept+'-'+(Math.random().toString(36)+'0000').slice(2,6);
  s.device=(Math.random().toString(36)+'000000').slice(2,8);
  statSave(s);
}
let statBusy=false;
async function statSend(){
  const s=statLoad();
  if(statBusy||!STAT_URL||!s.code||!s.days||!navigator.onLine)return;
  statBusy=true;
  try{
    const res=await fetch(STAT_URL,{method:'POST',body:JSON.stringify({code:s.code,device:s.device,ver:APP_VER,days:s.days})});
    if((await res.text())==='ok'){   // 받은 것이 확인되면 60일 지난 기록만 정리
      const t=statLoad(),old=statDay(new Date(Date.now()-60*864e5));
      Object.keys(t.days||{}).forEach(d=>{if(d<old)delete t.days[d]});statSave(t)}
  }catch(e){}
  statBusy=false;
}
addEventListener('online',statSend);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)statSend()});
