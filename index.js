'use strict'
const {AsyncLocalStorage} = require('node:async_hooks')
const {Controller, Post, Req, Res, Inject} = require('@nestjs/common')
const {PaymentMethodHandler, LanguageCode, VendurePlugin, PluginCommonModule,
  TransactionalConnection, RequestContextService, OrderService, Payment} = require('@vendure/core')
const {createHmac, timingSafeEqual} = require('node:crypto')
const pairs = {
  USDC:['solana','ethereum','bnb'], USDT:['solana','ethereum','tron','bnb'],
  EURC:['solana','ethereum'], SOL:['solana'], ETH:['ethereum'], BTC:['bitcoin'],
  TRX:['tron'], BNB:['bnb']
}
const currencies = ['USD','EUR','GBP','AED','JPY','CAD','AUD','SGD','INR']
function check(ok) { if (!ok) throw Error('AurasPay: invalid or unmatched payment') }
function id(x) { check(typeof x==='string' && /^[a-zA-Z0-9_-]{1,95}$/.test(x)); return x }
function price(x,code) {
  check(currencies.includes(code) && /^\d{1,10}(\.\d{1,2})?$/.test(String(x)) &&
    Number(x)>0 && (code!=='JPY'||Number.isInteger(Number(x))))
  return Number(x)
}
function match(p,q) {
  check(p.id===q.id && p.reference===q.reference && p.fiatCurrency===q.fiatCurrency &&
    price(p.fiatAmount,p.fiatCurrency)===q.fiatAmount && p.currency===q.currency &&
    p.network===q.network && p.recipientAddress===q.recipientAddress &&
    (q.cryptoAmount===undefined || String(p.amount)===q.cryptoAmount))
}

const pending = 'AwaitingAurasPay'
const verified = new AsyncLocalStorage()
const creating = new Set()
let config
class Gateway {
  constructor(cfg) {this.cfg = cfg}
  async api(path,body) {
    const res=await fetch('https://auraspay.com/api/v1/payment-links'+path,{
      method:body?'POST':'GET', redirect:'error',signal:AbortSignal.timeout(10000),
      headers:{'X-API-Key':this.cfg.apiKey,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined
    })
    check(res.ok)
    const json=await res.json()
    check(json.success===true && json.data)
    const p=json.data.payment??json.data
    return {...p,recipientAddress:p.recipientAddress??p.recipientWallet}
  }

  async create(order, amount, input) {
    const {currency, network} = input || {}
    check(typeof currency==='string' && Object.hasOwn(pairs,currency) && pairs[currency].includes(network))
    const recipientAddress = this.cfg.wallets[network]
    check(recipientAddress?.trim() && order.state==='ArrangingPayment' &&
      Number.isSafeInteger(amount) && amount===order.totalWithTax &&
      !order.payments?.some(p=>[pending,'Authorized','Settled'].includes(p.state)))
    const fiatCurrency = order.currencyCode
    const fiatAmount = price(amount / (fiatCurrency==='JPY'?1:100),fiatCurrency)
    const reference = 'vendure-'+id(order.code)
    const body = {reference,fiatCurrency,fiatAmount,currency,network}
    check(!creating.has(reference))
    creating.add(reference)
    try {
      const p = await this.api('',{...body,label:'Vendure order '+order.code})
      const quote = {...body,recipientAddress,id:id(p.id),cryptoAmount:String(p.amount)}
      match(p,quote)
      check(p.status==='PENDING' && Number.isFinite(Number(p.amount)) && Number(p.amount)>0 &&
        /^https:\/\/(www\.)?auraspay\.com\/pay\/[\w-]+\/?$/.test(p.publicUrl))
      return {amount,state:pending,transactionId:p.id,metadata:{quote,public:{checkoutUrl:p.publicUrl}}}
    } finally {creating.delete(reference)}
  }
  parse(raw,sig) {
    check(Buffer.isBuffer(raw) && raw.length<=65536 && typeof sig==='string' && /^sha256=[a-f0-9]{64}$/.test(sig))
    check(timingSafeEqual(createHmac('sha256',this.cfg.webhookSecret).update(raw).digest(),Buffer.from(sig.slice(7),'hex')))
    const e = JSON.parse(raw.toString('utf8'))
    check(typeof e.event_type==='string')
    return e.event_type==='payment.completed'?id(e.data?.payment?.id):null
  }
}
const handler = new PaymentMethodHandler({
  code:'auraspay',
  description:[{languageCode:LanguageCode.en,value:'AurasPay — Crypto and stablecoin payments'}],
  args:{},
  async createPayment(ctx,order,amount,args,input) {
    try {return await new Gateway(config).create(order,amount,input)}
    catch {return {amount,state:'Error',errorMessage:'AurasPay link unavailable. Check the merchant dashboard before retrying.'}}
  },
  async settlePayment(ctx,order,payment) {
    const key=verified.getStore()
    check(key && key===payment.transactionId && payment.state===pending)
    return {success:true}
  }
})
const processGuard = {
  transitions:{Created:{to:[pending],mergeStrategy:'merge'},[pending]:{to:['Settled','Cancelled']}},
  onTransitionStart(from,to,{payment}) {
    if(from===pending && to==='Settled' && (!payment.transactionId || verified.getStore()!==payment.transactionId))
      return 'A verified AurasPay notification is required'
  }
}
class Notifications {
  constructor(db,contexts,orders) {Object.assign(this,{db,contexts,orders})}
  async receive(req,res) {
    const gateway=new Gateway(config)
    let key
    try {key=gateway.parse(req.rawBody,req.headers['x-auras-signature'])}
    catch {return res.status(401).end()}
    if(!key)return res.status(204).end()
    try {
      const ctx=await this.contexts.create({apiType:'admin',channelOrToken:config.channelToken})
      const result=await this.db.withTransaction(ctx,async tx=>{
        const repo=this.db.getRepository(tx,Payment)
        const lock=['postgres','mysql','mariadb'].includes(this.db.rawConnection.options.type)?{mode:'pessimistic_write'}:undefined
        const payment=await repo.findOne({where:{transactionId:key,method:'auraspay'},lock})
        if(!payment)return 404
        if(payment.state==='Settled')return 204
        const {order}=await repo.findOneOrFail({where:{id:payment.id},relations:['order']})
        const fresh=await this.orders.findOne(tx,order.id,['payments'])
        const q=payment.metadata.quote
        if(!fresh || payment.state!==pending || fresh.state!=='ArrangingPayment' ||
          q.id!==key || q.reference!=='vendure-'+fresh.code || q.fiatCurrency!==fresh.currencyCode ||
          fresh.totalWithTax!==payment.amount || q.fiatAmount!==payment.amount/(fresh.currencyCode==='JPY'?1:100) ||
          fresh.payments.some(p=>['Settled','Authorized'].includes(p.state)))return 409
        const remote=await gateway.api('/'+key)
        if(remote.status!=='COMPLETED')return 409
        match(remote,q)
        const settled=await verified.run(key,()=>this.orders.settlePayment(tx,payment.id))
        check(settled.state==='Settled')
        const updated=await this.orders.findOne(tx,order.id)
        check(updated?.state==='PaymentSettled')
        return 204
      })
      return res.status(result).end()
    }catch{return res.status(503).end()}
  }
}
Controller('auraspay')(Notifications)
;[TransactionalConnection,RequestContextService,OrderService].forEach((t,i)=>Inject(t)(Notifications,undefined,i))
Req()(Notifications.prototype,'receive',0)
Res()(Notifications.prototype,'receive',1)
Post('webhook')(Notifications.prototype,'receive',Object.getOwnPropertyDescriptor(Notifications.prototype,'receive'))
class AurasPayPlugin {
  static init(options) {
    check(options.apiKey?.trim() && options.webhookSecret?.trim() && Object.keys(options.wallets||{}).length)
    config=options
    return AurasPayPlugin
  }
}
VendurePlugin({
  imports:[PluginCommonModule],controllers:[Notifications],compatibility:'~3.9.0',
  configuration(c) {
    c.paymentOptions.paymentMethodHandlers.push(handler)
    c.paymentOptions.process.push(processGuard)
    return c
  }
})(AurasPayPlugin)
function availablePairs(wallets) {
  return Object.entries(pairs).flatMap(([coin,nets])=>nets.filter(n=>wallets[n]?.trim()).map(n=>coin+':'+n))
}
module.exports={AurasPayPlugin,availablePairs}
