const {test}=require('node:test');
const assert=require('node:assert/strict');

const {
  createPublicHistoryTransport,
  publicHistoryOrigin
}=require('../home-history.js');

const day='2026-12-17';
const key='sb_publishable_local_test';
const args={media:'movie',language:'en',day};

function factory(fetcher,extra={}){
  return createPublicHistoryTransport({
    fetcher,publicKey:key,now:()=>day,...extra
  });
}

const ok=rows=>({ok:true,json:async()=>rows});

test('Published site enabled',()=>{
  assert.equal(publicHistoryOrigin({
    location:{origin:'https://ihormich.github.io',
      pathname:'/kinoglobus/'}
  }),true);
});

test('Native Capacitor enabled',()=>{
  assert.equal(publicHistoryOrigin({
    location:{hostname:'localhost'},
    Capacitor:{isNativePlatform:()=>true}
  }),true);
});

test('Ordinary local testing remains isolated',()=>{
  assert.equal(publicHistoryOrigin({
    location:{origin:'http://127.0.0.1:4173',
      hostname:'127.0.0.1'}
  }),false);
});

test('Privileged key rejected',()=>{
  assert.throws(()=>createPublicHistoryTransport({
    fetcher:async()=>ok([]),
    publicKey:'sb_secret_not_allowed'
  }));
});

test('Correct endpoint, method and public headers',async()=>{
  const transport=factory(async(url,options)=>{
    assert.match(url,/\/rpc\/moven_history_today$/);
    assert.equal(options.method,'POST');
    assert.equal(options.headers.apikey,key);
    assert.equal(options.headers.Authorization,undefined);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.deepEqual(JSON.parse(options.body),{
      p_media_type:'movie',p_language:'en'
    });
    return ok([]);
  });
  assert.deepEqual(await transport(args),[]);
});

test('Invalid media and language rejected',async()=>{
  const transport=factory(()=>{throw Error('Unexpected request')});
  await assert.rejects(transport({...args,media:'person'}));
  await assert.rejects(transport({...args,language:'invalid'}));
});

test('HTTP error rejected',async()=>{
  await assert.rejects(factory(async()=>({ok:false}))(args));
});

test('Invalid response rejected',async()=>{
  await assert.rejects(factory(async()=>ok({rows:[]}))(args));
});

test('Response limit enforced',async()=>{
  await assert.rejects(factory(async()=>ok(Array(13).fill({})))(args));
});

test('Mismatched calendar day rejected',async()=>{
  await assert.rejects(factory(async()=>ok([
    {release_date:'2000-12-18'}
  ]))(args));
});

test('Already aborted request does not reach network',async()=>{
  const controller=new AbortController();
  controller.abort();
  let called=false;
  await assert.rejects(factory(async()=>{
    called=true;return ok([]);
  })({...args,signal:controller.signal}));
  assert.equal(called,false);
});

test('UTC midnight invalidates pending response',async()=>{
  let current=day;
  const transport=factory(async()=>{
    current='2026-12-18';
    return ok([]);
  },{now:()=>current});
  await assert.rejects(transport(args));
});

test('Timeout cancels pending request',async()=>{
  const transport=factory((url,options)=>new Promise((resolve,reject)=>{
    options.signal.addEventListener('abort',()=>reject(Error('aborted')));
  }),{timeoutMs:10});
  await assert.rejects(transport(args));
});
