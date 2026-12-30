const {test}=require('node:test')
const assert=require('node:assert/strict')
const {bootstrap,mergeConfig,Payment,Order,TransactionalConnection}=require('@vendure/core')
const {testConfig}=require('@vendure/testing')
const {populateForTesting}=require('@vendure/testing/lib/data-population/populate-for-testing')
const {AurasPayPlugin,availablePairs}=require(process.env.AURASPAY_TEST_PACKAGE || './')
const {createHmac}=require('node:crypto')
const wallets={solana:'fixture',ethereum:'fixture',bitcoin:'fixture',bnb:'fixture',tron:'fixture'}
test('Vendure checkout + signed notifications',async t=>{
 assert.equal(availablePairs(wallets).length,14)
 const initialData=require('./node_modules/@vendure/create/assets/initial-data.json')
 initialData.paymentMethods=[{name:'AurasPay',handler:{code:'auraspay',arguments:[]}}]
 const config=mergeConfig(testConfig,{dbConnectionOptions:{type:'sqljs',synchronize:true,autoSave:false,location:undefined},apiOptions:{hostname:'127.0.0.1',port:9370},plugins:[AurasPayPlugin.init({apiKey:'fixture',webhookSecret:'fixture',wallets})]})
 const app=await populateForTesting(config,async c=>{
   const server=await bootstrap(c,{nestApplicationOptions:{rawBody:true,abortOnError:false}})
   t.after(()=>server.close())
   return server
 },{initialData,customerCount:0,productsCsvPath:require.resolve('@vendure/create/assets/products.csv'),logging:false})
 let token,remote
 const base='http://127.0.0.1:9370'
 const nativeFetch=global.fetch
 global.fetch=async(url,opts)=>{
   if(url.toString().startsWith(base+'/'))return nativeFetch(url,opts)
   assert.match(String(url),/^https:\/\/auraspay\.com\/api\/v1\/payment-links/)
   if(opts.method==='POST')remote={...JSON.parse(opts.body),status:'PENDING',id:'test1',amount:'215',recipientWallet:'fixture',publicUrl:'https://auraspay.com/pay/test1'}
   return Response.json({success:true,data:remote})
 }
 t.after(()=>global.fetch=nativeFetch)
 async function gql(query){
   const r=await fetch(base+'/shop-api',{method:'POST',headers:{'Content-Type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({query})})
   token=r.headers.get('vendure-auth-token')||token
   const j=await r.json()
   if(j.errors)throw Error(j.errors[0].message)
   const first=Object.values(j.data)[0]
   if(first?.message)throw Error(first.message)
   return first
 }
 const part='{...on Order{id code state} ...on ErrorResult{message}}'
 const order=await gql('mutation{addItemToOrder(productVariantId:"1",quantity:1)'+part+'}')
 await gql('mutation{setCustomerForOrder(input:{emailAddress:"buyer@example.org",firstName:"Test",lastName:"Buyer"})'+part+'}')
 await gql('mutation{setOrderShippingAddress(input:{streetLine1:"Main",city:"London",postalCode:"SW1A 1AA",countryCode:"GB"})'+part+'}')
 const shipping=await gql('{eligibleShippingMethods{id}}')
 await gql('mutation{setOrderShippingMethod(shippingMethodId:["'+shipping[0].id+'"])'+part+'}')
 await gql('mutation{transitionOrderToState(state:"ArrangingPayment")'+part+'}')
 const methods=await gql('{eligiblePaymentMethods{code isEligible}}')
 assert.ok(methods.some(m=>m.code==='auraspay' && m.isEligible))
 const result=await gql('mutation{addPaymentToOrder(input:{method:"auraspay",metadata:{currency:"USDC",network:"solana"}}){...on Order{state payments{state metadata}} ...on ErrorResult{message}}}')
 assert.equal(result.state,'ArrangingPayment')
 assert.equal(result.payments[0].state,'AwaitingAurasPay')
 assert.deepEqual(result.payments[0].metadata,{public:{checkoutUrl:remote.publicUrl}})
 const notify=async(type,bad=false)=>{
  const raw=JSON.stringify({event_type:type,data:{payment:{id:'test1'}}})
  const sig='sha256='+createHmac('sha256','fixture').update(raw).digest('hex')
  return (await fetch(base+'/auraspay/webhook',{method:'POST',headers:{'content-type':'application/json','x-auras-signature':sig},body:raw+(bad?' ':'')})).status
 }
 assert.equal(await notify('webhook.test'),204)
 assert.equal(await notify('payment.completed',true),401)
 assert.equal(await notify('payment.completed'),409)
 remote.status='COMPLETED'
 const valid={...remote}
 for(const [field,value] of Object.entries({fiatAmount:0.01,currency:'ETH',network:'ethereum',reference:'other',recipientWallet:'wrong',amount:'216',id:'test2',fiatCurrency:'AED'})){
   remote={...valid,[field]:value}
   assert.notEqual(await notify('payment.completed'),204,field)
 }
 remote=valid
 const db=app.get(TransactionalConnection).rawConnection
 assert.equal(await db.getRepository(Payment).countBy({state:'Settled'}),0)
 assert.equal(await notify('payment.completed'),204)
 assert.equal(await notify('payment.completed'),204)
 assert.equal(await db.getRepository(Payment).countBy({state:'Settled'}),1)
 assert.equal((await db.getRepository(Order).findOneByOrFail({code:order.code})).state,'PaymentSettled')
})
