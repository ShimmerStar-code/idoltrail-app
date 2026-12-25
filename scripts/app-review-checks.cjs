// 从 idoltrail-app 根目录执行。只加载本地源码，替换网络、原生能力及持久化接口。
const fs = require('node:fs')
const path = require('node:path')
// 可传入项目根目录。检查只在受信任的项目目录中运行，按当前文件和函数名抽取页面逻辑。
// 退出码 1 表示发现与预期不同的行为，2 表示检查脚本本身执行失败。
if (process.argv[2]) process.chdir(process.argv[2])
if (!fs.existsSync('src/pages/subscribe/index.vue')) {
  console.error('请在 idoltrail-app 根目录运行，或将该目录的路径作为第一个参数。')
  process.exit(2)
}
const appRequire = require('node:module').createRequire(path.resolve('package.json'))
const ts = appRequire('typescript')
const vue = appRequire('vue')
const pinia = appRequire('pinia')
const read = file => fs.readFileSync('src/' + file, 'utf8')
const noop = () => {}
const tick = () => new Promise(resolve => setImmediate(resolve))
// CI 使用 Node 20。
function pending() {
  let resolve, reject
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}
const results = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify({actual, expected}))
  results.push(ok)
}
function load(file, mocks, uni = {}, timers = {}) {
  const js = ts.transpileModule(read(file), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
  }}).outputText
  const imports = { vue, pinia, ...mocks }
  const out = {}
  const log = Object.create(console)
  log.log = noop
  log.error = (...args) => { if(args[1]?.message !== 'mock') console.error(...args) }
  new Function('exports', 'require', 'uni', 'console', 'setTimeout', 'clearTimeout', js)(out, id => {
    if (!(id in imports)) throw Error('Missing mock for ' + id)
    return imports[id]
  }, uni, log, timers.setTimeout ?? setTimeout, timers.clearTimeout ?? clearTimeout)
  return out
}
function page(file, names, context, hooks = []) {
  const script = appRequire('@vue/compiler-sfc').parse(read(file)).descriptor.scriptSetup.content
  const ast = ts.createSourceFile(file, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const body = names.map(name => {
    const node = ast.statements.find(n => (n.name || n.declarationList?.declarations[0]?.name)?.text === name)
    if (!node) throw Error('Missing declaration ' + name)
    return node.getText(ast)
  }).join('\n')
  const callbacks = ast.statements.filter(n=>ts.isExpressionStatement(n) && ts.isCallExpression(n.expression) &&
    hooks.includes(n.expression.expression.getText(ast))).map(n=>n.getText(ast)).join('\n')
  const js = ts.transpileModule(body + '\n' + callbacks, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText
  return new Function(...Object.keys(context), js + '\nreturn {' + names.join(',') + '}')(...Object.values(context))
}
async function lists() {
  for (const home of [true, false]) {
    const a = pending(), b = pending()
    const eventApi = {list: ({city}) => (city === 'A' ? a : b).promise}
    const deps = {'@/api/event': { eventApi }, '@/constants/eventMeta': { GENERIC_AUDIENCE_NOTICE: '' }}
    deps['@/composables/useEventFeed'] = load('composables/useEventFeed.ts',deps)
    const store = home ? load('stores/home.ts',deps).useHomeStore() : load('stores/event.ts',deps).useEventStore()
    const get = home ? store.fetchFeed : store.fetchList
    const tasks = ['A','B','A'].map(city => get({city}))
    a.resolve({list:[{id:1, city:'A'}],total:1,page:1})
    b.resolve({list:[{id:2, city:'B'}],total:1,page:1})
    await Promise.all(tasks)
    check('B05 ' + (home ? 'home' : 'event') + ' A-B-A', (home ? store.feed : store.list).list[0]?.city, 'A')
    const later = pending()
    eventApi.list = ({city,page}) => page === 2 ? later.promise : Promise.resolve({page:1,total:2,list:[{id:1,city}]})
    await get({city:'C'})
    const more = store.loadMore({city:'C'})
    await get({city:'D'})
    await get({city:'C'})
    later.resolve({page:2,total:2,list:[{id:2,city:'C'}]})
    await more
    check('B05 ' + (home ? 'home' : 'event') + ' stale page', (home ? store.feed : store.list).list.length,1)
    if (home) continue
    const slow = pending()
    eventApi.detail = id => id === 10 ? Promise.resolve({id}) : slow.promise
    await store.fetchDetail(10)
    const slowRequest = store.fetchDetail(20)
    await store.fetchDetail(10)
    check('B06 detail cache immediate',store.detail?.id,10)
    slow.resolve({id:20})
    await slowRequest
    check('B06 detail after late response',store.detail?.id,10)
  }
}
async function venues() {
  const a = pending(), calls = []
  const venueApi = {listByCity: id => {
    calls.push(id)
    return id === 'A' ? a.promise : Promise.resolve({list:[{city:'B'}],total:1})
  }}
  const pageState = page('pages/subscribe/index.vue',
    ['venueQuery','cityPickerVisible','venueCity','venueList','venueLoading','venuePage','venueTotal','venueLoadingMore',
      'VENUE_PAGE_SIZE','onCityPickedForVenue','loadVenuePage'], {venueApi,ref:vue.ref})
  const requests = ['A','B'].map(id => pageState.onCityPickedForVenue({id,name:id}))
  a.resolve({list:[{city:'A'}],total:1})
  await Promise.all(requests)
  check('B07 venue location and rows', [pageState.venueCity.value.id,pageState.venueList.value[0]?.city,calls], ['B','B',['A','B']])
}
const alarms = {syncTicketAlarms:noop, clearTicketAlarms:noop}
async function subscriptions() {
  const rows = Array.from({length:30}, (_,i)=> ({event:{id:i+1, start_date:'2030-01-01'}}))
  const cancel = pending()
  const subscriptionApi = {
    myEvents:async (status,p,size)=>status==='ongoing'?{list:rows.slice(0,size),total:30}:{list:[],total:0},
    myArtists:async()=>({list:[]}),myVenues:async()=>({list:[]}),artistRelatedEvents:async()=>({list:[]}),
    unsubscribeEvent:()=>cancel.promise
  }
  const store = load('stores/subscribe.ts',{
    '@/api/subscription':{subscriptionApi}, '@/utils/ticketAlarms':alarms, '@/utils/analytics':{track:noop},
    '@/constants/analytics':{ANALYTICS_EVENTS:{}}, '@/utils/xiaomiSubscribe':{}
  }).useSubscribeStore()
  const view = page('pages/subscribe/index.vue',
    ['EVENT_PAGE_SIZE','loadAllTabs','loadScheduleData','scheduleItems'],{store,activeTab:vue.ref(3),computed:vue.computed})
  await view.loadScheduleData()
  check('B08 schedule on entering',view.scheduleItems.value.length,30)
  await view.loadAllTabs()
  check('B08 schedule on return',view.scheduleItems.value.length,30)
  const action = store.toggleEvent(1).catch(noop)
  store.reset()
  cancel.reject(Error('mock'))
  await action
  check('B03 failed unsubscribe after reset',store.isEventSubscribed(1),false)
}
async function notifications() {
  const wait = pending(), first = pending()
  const notificationApi = {getSettings:()=>wait.promise,list:(_p,_n,filter)=>filter?Promise.resolve({list:[],total:0}):first.promise}
  const store = load('stores/notification.ts',{
    '@/utils/ticketAlarms':alarms,'@/api/notification':{notificationApi},'@/types/notification':{DEFAULT_NOTIFICATION_TYPES:{}},
    '@/utils/device':{},'@/utils/privacy':{}
  }).useNotificationStore()
  const settings = store.fetchSettings()
  store.reset()
  const afterReset = store.settings.pushEnabled
  wait.resolve({pushEnabled:!afterReset})
  await settings
  check('B03 old settings after reset',store.settings.pushEnabled,afterReset)
  const request = store.fetchList()
  await store.setFilterType('ticket_sale_reminder')
  first.reject(Error('mock'))
  await request
  check('B09 late error after changing filter',store.error,'')
  store.reset()
  const result = pending()
  let count = 0
  notificationApi.list = () => {count++;return result.promise}
  notificationApi.unreadCount = async () => ({count:0})
  const callbacks = {}
  page('pages/profile/messages.vue',['PAGE_SIZE','currentPage'],{
    ref:vue.ref,notifStore:store,userStore:{isLoggedIn:true},
    onLoad:fn=>callbacks.load=fn,onShow:fn=>callbacks.show=fn
  },['onLoad','onShow'])
  const task = callbacks.load()
  callbacks.show()
  check('B10 messages first-page requests',count,1)
  result.resolve({list:[],total:0})
  await task
  await tick()
}
async function artist() {
  const loading = pending(), callbacks = {}
  let count = 0
  const artistApi = {detail:()=>{count++;return loading.promise}}
  const store = load('stores/artist.ts',{'@/api/artist':{artistApi}}).useArtistStore()
  page('pages/artist/detail.vue',['artistId'],{
    ref:vue.ref,artistStore:store,store,
    onLoad:fn=>callbacks.load=fn,onShow:fn=>callbacks.show=fn
  },['onLoad','onShow'])
  callbacks.load({id:'1'})
  callbacks.show()
  check('B10 artist opening requests',count,1)
  loading.resolve({id:'1'})
  await tick()
}
async function correction(){
  const requests = [], timers = []
  const hooks = {}
  const redirect = load('composables/useSubmissionRedirect.ts',{
    '@dcloudio/uni-app':{onShow:fn=>hooks.show=fn,onHide:fn=>hooks.hide=fn,onUnload:fn=>hooks.unload=fn}
  },{showToast:noop},{setTimeout:(_,ms)=>timers.push(ms),clearTimeout:()=>timers.pop()})
  const form = page('pages/correction/index.vue',[
    'recordType','recordId','sessionId','recordTitle','submitting','current','enabled','values','labels',
    'images','reason','sourceUrl','errors','isEventCorrection','clearErrors','submit'
  ], {
    ref:vue.ref,reactive:vue.reactive,computed:vue.computed,fieldDefs:vue.ref([{field:'title'}]),
    submissionApi:{create:async data=>requests.push(data)},uni:{showToast:noop},t:key=>key,
    ...redirect.useSubmissionRedirect()
  })
  form.recordId.value = '100'
  form.recordTitle.value = 'Before'
  form.current.title = {value:'Before',label:'Before'}
  form.enabled.title = true
  form.values.title = 'After'
  form.reason.value = 'Correction'
  form.images.value = ['mock-image']
  await form.submit()
  check('B04 first correction request',requests.length,1)
  await form.submit()
  check('B04 correction before redirect',[requests.length,timers],[1,[800]])
  hooks.unload()
  check('B04 no redirect after unload',timers.length,0)
}
async function sessions() {
  let account = 'A'
  const requests = []
  const storage = {ensureAuthStorageReady:noop,getRefreshToken:()=>account,getAccessToken:()=>account,
    getRefreshExpiresAt:()=>0,getAccessExpiresAt:()=>0,getRefreshedAt:()=>Date.now(),setTokens:(_,rt)=>account=rt}
  const api = load('utils/request.ts',{
    '@/utils/storage':storage, '@/utils/apiBase':{ensureApiBaseReady:noop,getApiBaseUrl:()=>''}
  },{request:r=>requests.push(r),showToast:noop})
  const update = api.refreshSessionNow().catch(noop)
  await tick()
  account = 'B'
  const success = data => ({statusCode:200,data:{code:0,data}})
  requests.shift().success(success({access_token:'A2',refresh_token:'A2'}))
  await update
  check('B01 refresh after switch',account,'B')
  account = 'A'
  const write = api.request('/mock',{method:'POST'}).catch(noop)
  await tick()
  account = 'B'
  requests.shift().success({statusCode:401,data:{code:40102}})
  await tick()
  if (requests[0]?.url === '/auth/refresh') {
    requests.shift().success(success({access_token:'B2',refresh_token:'B2'}))
    await tick()
  }
  check('B02 old action replayed under B',requests.some(r=>r.url==='/mock'),false)
  for(const r of requests) r.success(success({}))
  await write
  api.changeSession()
  account = 'C'
  const simultaneous = [api.refreshSessionNow(),api.refreshSessionNow()]
  await tick()
  check('B01 same-session renewal count',requests.length,1)
  requests.shift().success(success({access_token:'C1',refresh_token:'C2'}))
  check('B01 same-session renewal',await Promise.all(simultaneous),['C1','C1'])
  const retry = api.request('/normal')
  await tick()
  requests.shift().success({statusCode:401,data:{code:40102}})
  await tick()
  requests.shift().success(success({access_token:'C3',refresh_token:'C4'}))
  await tick()
  const replay = requests.shift()
  check('B02 normal replay',replay.header.Authorization,'Bearer C3')
  replay.success(success('ok'))
  check('B02 normal response',await retry,'ok')
}
function sharedRules() {
  const {resolvePushUrl, parsePushPayload} = load('utils/pushPayload.ts',{})
  check('R08 push event',resolvePushUrl(parsePushPayload({payload:JSON.stringify({relatedType:'event',relatedId:4,changeId:'5'})})),'/pages/event/detail?id=4&changeId=5')
  check('R08 push fallback',resolvePushUrl(parsePushPayload({data:{}})),'/pages/profile/messages')
  check('sale reminder opens session',resolvePushUrl({relatedType:'event',relatedId:4,sessionId:'7'}),'/pages/event/detail?id=4&sessionId=7')
  const {monthDays,moveMonth} = load('utils/calendarDates.ts',{})
  check('L04 leap day',monthDays(2028,2).filter(d=>d.getMonth()===1).length,29)
  check('L04 previous year',moveMonth(2027,1,-1).getFullYear(),2026)
  const days = monthDays(2026,11,true)
  check('L04 six distinct weeks',new Set(days.map(day=>day.toDateString())).size,42)
  const {NOTIFICATION_TYPES} = load('constants/notification.ts',{})
  const {DEFAULT_NOTIFICATION_TYPES} = load('types/notification.ts',{})
  check('R05 settings and filters',NOTIFICATION_TYPES.map(t=>t.value).sort(),Object.keys(DEFAULT_NOTIFICATION_TYPES).sort())
}
async function history() {
  const disk = new Map()
  const kv = {
    setKv: async (key, data) => { disk.set(key, data) },
    removeKv: async key => { disk.delete(key) },
  }
  const deps = { '@/utils/recentHistory':load('utils/recentHistory.ts',{'@/utils/kv':kv},{getStorageSync:key=>disk.get(key)}) }
  const home = load('utils/searchHistory.ts',deps)
  const artist = load('utils/artistSearchHistory.ts',deps)
  for(let i=0;i<25;i++) {
    home.addSearchHistory('Home'+i)
    artist.addArtistSearchHistory('Artist'+i)
  }
  home.addSearchHistory('  home23 ')
  check('R04 keyword history', [home.getSearchHistory().length,home.getSearchHistory()[0].q,artist.getArtistSearchHistory().length],[10,'home23',20])
  home.clearSearchHistory()
  await tick()
  check('Q03 ordered removal', [disk.has('fans:search:history'),disk.has('fans:search:artist:history')],[false,true])
}

async function submissions() {
  const first = pending()
  const response = pending()
  let request = first
  const state = page('pages/profile/submissions.vue',[
    'PAGE_SIZE','list','total','page','loading','loadingMore','failed','version','resetList','load','loadMore'
  ], {ref:vue.ref,submissionApi:{mine:()=>request.promise}})
  const initial = state.load()
  first.reject(Error('mock'))
  await initial
  check('Q04 first page failure', state.failed.value,true)
  request = {promise:Promise.resolve({list:[{id:1}],total:2})}
  await state.load()
  request = response
  const append = state.loadMore()
  request = {promise:Promise.resolve({list:[{id:3}],total:1})}
  await state.load()
  response.resolve({list:[{id:2}],total:2})
  await append
  check('Q04 refresh during pagination',state.list.value.map(x=>x.id),[3])
}

async function refactors() {
  const {selectVisibleSessions} = load('utils/sessionSelection.ts',{'@/utils/sessionStatus':load('utils/sessionStatus.ts',{})})
  const sessions = Array.from({length:35},(_,i)=>({id:i+1,event_date:'2028-02-29'}))
  const visible = selectVisibleSessions(sessions,35,'2027-01-01')
  check('R02 selected session beyond limit',[visible.length,visible[29].id,sessions[29].id],[30,35,30])
  const changes = load('utils/eventChanges.ts',{'@/constants/eventMeta':{SESSION_STATUS_LABEL:{}}})
  check('R02 date change',changes.changeFieldLabel({field_name:'演出日期',action:'update'}),'演出改期')
  const draft = load('utils/submissionDraft.ts',{'@/utils/submissionSession':load('utils/submissionSession.ts',{'@/utils/sessionTime':load('utils/sessionTime.ts',{})})})
  const current = {target_type:'artist',artist:{name:' A ',country:'cn',gender:'Female',type:'Person',sort_name:'',description:'',aliases:[]},note:' clue ',source_url:''}
  const input = draft.buildPayload(current)
  check('R03 artist payload',[input.type,input.artist.name,input.artist.country,input.note],['artist','A','CN','clue'])
  const errors = {}
  draft.validateSubmissionStep({sessions:[]},'sessions',errors,key=>key,{})
  check('R03 missing session',errors.step,'submit.requiredSessions')
  const {stopProp} = load('utils/event.ts',{})
  let stopped = false
  const emitted = []
  const panel = page('components/Subscribe/VenueSubPanel.vue',['isSubscribed','onToggleTap','onToggle'],{
    stopProp,props:{subscribedIds:new Set()},emit:(event,value)=>emitted.push([event,value.venue.id]),
  })
  panel.onToggleTap({stopPropagation:()=>stopped=true},{id:'8'})
  check('R06 venue button',[stopped,emitted],[true,[['subscribe','8']]])
  let granted=false, syncs=0
  const push=load('composables/useSubscriptionPush.ts',{
    '@/stores/notification':{useNotificationStore:()=>({requestSystemNotifyPermission:async()=>granted})},
    '@/composables/usePush':{syncPushToken:async()=>syncs++}
  })
  check('R07 denied',[await push.enableSubscriptionPush(),syncs],[false,0])
  granted=true
  check('R07 granted',[await push.enableSubscriptionPush(),syncs],[true,1])
  const unmount = []
  const sms = load('composables/useSmsCountdown.ts',{vue:{ref:vue.ref,onUnmounted:fn=>unmount.push(fn)}})
  const one=sms.useSmsCountdown(), two=sms.useSmsCountdown()
  try {
    one.startCountdown(60)
    one.pauseCountdown()
    two.restoreCountdown()
    check('R08 cooldown survives page change',two.countdown.value>0 && two.countdown.value<=60,true)
  } finally {unmount.forEach(fn=>fn())}
}

async function accountBoundaries() {
  const disk = new Map()
  const delayed = pending()
  const {createSubmissionDraftStorage} = load('utils/submissionDraftStorage.ts', {
    '@/utils/kv': {
      getKv: async key => disk.get(key) ?? null,
      setKv: async (key, value) => { await delayed.promise; disk.set(key, value) },
      removeKv: async key => disk.delete(key)
    }
  })
  const first = createSubmissionDraftStorage(1, '')
  const other = createSubmissionDraftStorage(2, '')
  const data = {target_type:'event_session',target:{id:'123'},note:'first'}
  const save = first.save(data, 2)
  data.note = 'changed'
  delayed.resolve()
  await save
  check('R03 snapshot and account',[(await first.restore()).note,await other.restore()],['first',null])
  const scoped = createSubmissionDraftStorage(1, '123')
  check('R03 resume by event',[(await scoped.restore()).step,await first.restore()],[2,null])
  void scoped.save(data, 3)
  await scoped.remove()
  check('R03 submit clears pending writes',await scoped.restore(),null)

  let version=1, success=0, cleared=0, accepted=0
  const agreement = pending()
  const {useLoginCompletion} = load('composables/useLoginCompletion.ts',{
    '@/api/auth':{authApi:{acceptAgreement:() => agreement.promise}},
    '@/utils/agreementContent':{getEffectiveAgreementVersion:()=>1},
    '@/utils/request':{sessionVersion:()=>version}
  }, {}, {setTimeout:noop})
  const error = vue.ref('')
  const {finishLogin,signingAgreements} = useLoginCompletion({
    notifyLoginSuccess:async()=>success++,setAgreementOK:()=>accepted++,clear:()=>cleared++
  },error)
  const response = {agreement_required:true,missing_agreements:['terms']}
  const stale = finishLogin(response)
  version++
  agreement.reject(new Error('mock'))
  await stale
  check('R08 stale consent',[success,cleared,accepted],[0,0,0])
  await finishLogin(response)
  check('R08 consent failure',[success,cleared,accepted,!!error.value,signingAgreements.value],[0,1,0,true,false])
  await finishLogin({agreement_required:false})
  check('R08 login success',success,1)

  const report = pending()
  let reports=0, unbinds=0
  const {createPushBinding} = load('composables/pushBinding.ts',{
    '@/api/push':{pushApi:{
      reportPushToken:async()=>{ if (++reports===1) await report.promise },
      unbindPushToken:async()=>unbinds++
    }},
    '@/utils/device':{getDeviceId:()=>1,getPushPlatform:()=>1,getPushVendor:()=>1},
    '@/utils/xiaomiSubscribe':{syncXiaomiSubscribeState:noop},
    '@/utils/storage':{getAccessToken:()=>String(version)},
    '@/utils/env':{PUSH_ENABLED:true}
  })
  const binding=createPushBinding({getPushClientId:async()=>'cid',readCachedCid:()=>'cid',pushDiagOnce:noop})
  const firstReport=binding.syncPushToken()
  const concurrent=binding.syncPushToken()
  const priorLogout=binding.unbindPushToken()
  version++
  binding.resetPushTokenBinding()
  const currentReport=await binding.syncPushToken()
  report.resolve()
  await priorLogout
  check('R08 logout during switch',[await firstReport,await concurrent,currentReport,unbinds],[false,false,true,0])
  await binding.syncPushToken()
  check('R08 same device, different account',reports,2)
  await binding.unbindPushToken()
  check('R08 current logout',unbinds,1)
}

function languageCoverage() {
  function messages(lang) {
    const entries = new Map()
    function visit(obj, path) {
      for (const [key, item] of Object.entries(obj)) {
        const name = path ? path + '.' + key : key
        if (item && typeof item === 'object') visit(item, name)
        else {
          const value = typeof item === 'function' ? item({named:key=>'{' + key + '}'}) : item
          entries.set(name, value?.trim() ? (value.match(/\{\w+\}/g) ?? []).sort().join(',') : null)
        }
      }
    }
    visit(load('locale/' + lang + '.ts', {}).default, '')
    return entries
  }
  const zh = messages('zh')
  for (const lang of ['en', 'ja', 'ko']) {
    const other = messages(lang)
    const keys = [...new Set([...zh.keys(), ...other.keys()])]
    check('L05 ' + lang + ' messages and parameters', keys.filter(k =>
      zh.get(k) == null || zh.get(k) !== other.get(k)), [])
  }
}

async function sessionSubscriptions() {
  pinia.setActivePinia(pinia.createPinia())
  const currentSession = vue.ref({id: 3, sale_times: ['2030-01-02 09:00', '2030-01-01 12:00', '2030-01-01 12:00']})
  const view = page('pages/event/detail.vue', ['WEEKDAYS','saleRows'], {currentSession,computed:vue.computed})
  check('sale rounds sorted, local and unique',view.saleRows.value.map(r=>[r.date,r.weekday,r.clock]),
    [['2030.01.01','周二','12:00'],['2030.01.02','周三','09:00']])
  currentSession.value = {id: 4}
  check('no sales carried across sessions',view.saleRows.value,[])
  const save = pending(), ids = pending(), calls = []
  let syncs = 0
  const subscriptionApi = {
    mySessionIds:()=>ids.promise, myEventIds:async()=>({ids:['3']}),
    myArtistIds:async()=>({ids:[]}),myVenueIds:async()=>({ids:[]}),
    subscribeSession:id=>{ calls.push(id); return save.promise },
    unsubscribeSession:async()=>({subscribed:false}),
    mySessions:async()=>({list:[{session_id:3}],total:1}),
  }
  const store = load('stores/subscribe.ts',{
    '@/api/subscription':{subscriptionApi}, '@/utils/ticketAlarms':{syncTicketAlarms:()=>syncs++},
    '@/utils/analytics':{track:noop}, '@/constants/analytics':{ANALYTICS_EVENTS:{}},
    '@/utils/xiaomiSubscribe':{isXiaomiSubscribeConfigured:()=>false},
  }).useSubscribeStore()
  const read = store.fetchMySubscribedIds()
  const write = store.setSessionSubscription(3,true)
  await store.setSessionSubscription(3,true)
  save.resolve({subscribed:true})
  await write
  ids.resolve({ids:['8']})
  await read
  check('other sessions and home total retained',[store.isSessionSubscribed(8),store.subscriptionCount],[true,3])
  check('one write, stale read ignored',[calls,store.isSessionSubscribed(3),store.isSessionSubscribed(4)],[[3],true,false])
  await store.fetchMySessions()
  await store.setSessionSubscription(3,false)
  check('independent session removal and alarm sync',[store.isEventSubscribed(3),store.isSessionSubscribed(3),store.mySessions.length,syncs],[true,false,0,2])
  const late = store.setSessionSubscription(3,true).catch(noop)
  store.reset()
  await late
  check('late session save after reset',[store.isSessionSubscribed(3),store.pendingSessionIds.size],[false,0])
}

async function main(){
  languageCoverage()
  sharedRules()
  pinia.setActivePinia(pinia.createPinia())
  for (const run of [sessions,correction,lists,venues,subscriptions,notifications,artist,history,submissions,refactors,accountBoundaries]) await run()
  await sessionSubscriptions()
  console.log(results.filter(Boolean).length + '/' + results.length + ' checks passed')
  if(results.includes(false)) process.exitCode = 1
}
main().catch(e=>{console.error(e);process.exitCode=2})
