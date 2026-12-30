(function () {
'use strict';
const labels = { SOL: 'Solana', ETH: 'Ethereum', BTC: 'Bitcoin', TRX: 'TRON', BNB: 'BNB', USDC: 'USD Coin', USDT: 'Tether', EURC: 'Euro Coin' };
const networkIcons = { solana: 'solana', ethereum: 'ethereum', bitcoin: 'bitcoin', tron: 'tron', bnb: 'bnb-chain' };

function enhanceSelect(select, isCurrency, selector, refresh, base) {
    const details = document.createElement('details');
    details.className = 'ap-illustrated';
    const summary = document.createElement('summary');
    summary.className = 'ap-choice-control';
    summary.setAttribute('aria-label', isCurrency ? 'Pay with' : 'Blockchain network');
    const icon = document.createElement('img');
    icon.className = 'ap-choice-icon';
    icon.alt = '';
    const value = document.createElement('span');
    value.className = 'ap-choice-value';
    const title = document.createElement('strong');
    const subtitle = document.createElement('small');
    value.append(title, subtitle);
    summary.append(icon, value);
    select.before(details);
    details.append(summary, select);
    select.hidden = true;
    const menu = document.createElement('div');
    menu.className = 'ap-dropdown-menu';
    details.append(menu);
    summary.addEventListener('click', () => {
        for (const other of selector.querySelectorAll('details')) {
            if (other !== details) other.open = false;
        }
    });
    details.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') { details.open = false; summary.focus(); }
    });
    const getIcon = option => isCurrency ? option.dataset.icon : base + 'networks/' + networkIcons[option.value] + '.svg';
    return (coin, allowed) => {
        const selected = select.selectedOptions[0];
        if (!selected) return;
        icon.src = getIcon(selected);
        title.textContent = isCurrency ? selected.value : selected.textContent;
        subtitle.textContent = isCurrency ? labels[selected.value] : allowed.length + (allowed.length === 1 ? ' option' : ' options');
        menu.replaceChildren();
        for (const option of select.options) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'ap-dropdown-option';
            button.disabled = option.disabled;
            button.setAttribute('aria-pressed', String(option.selected));
            const picture = document.createElement('img');
            picture.src = getIcon(option);
            picture.alt = '';
            const copy = document.createElement('span');
            copy.className = 'ap-option-copy';
            const name = document.createElement('strong');
            name.textContent = isCurrency ? option.value : option.textContent;
            const hint = document.createElement('small');
            hint.textContent = option.disabled ? (isCurrency ? 'Unavailable at this store' : 'Unavailable for ' + coin) : (isCurrency ? labels[option.value] : 'Supported network');
            copy.append(name, hint);
            button.append(picture, copy);
            if (option.selected) {
                const check = document.createElement('span');
                check.className = 'ap-option-check';
                check.textContent = '✓';
                button.append(check);
            }
            button.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); select.value = option.value; refresh(); details.open = false; summary.focus(); });
            menu.append(button);
        }
    };
}
function init(root) {
  if (root.dataset.initialized) return;
  const input=root.querySelector('.ap-fallback select'), grid=root.querySelector('.ap-choice-grid');
  if (!input || !grid || !input.options.length) return;
  root.dataset.initialized='true';
  const base=root.dataset.assetBase;
  const pairs=Array.from(input.options).map(option=>option.value.split(':'));
  const defaultPair=input.value.split(':');
  const currency=document.createElement('select'), network=document.createElement('select');
  const networkNames={solana:'Solana',ethereum:'Ethereum',bitcoin:'Bitcoin',tron:'TRON',bnb:'BNB Chain'};
  for (const code of ['USDC','USDT','EURC','SOL','ETH','BTC','TRX','BNB']) {
    const option=document.createElement('option');
    option.value=code;option.textContent=labels[code];option.dataset.icon=base+'coins/'+code.toLowerCase()+'.svg';
    option.disabled=!pairs.some(pair=>pair[0]===code);currency.append(option);
  }
  for (const [code,name] of Object.entries(networkNames)) {
    const option=document.createElement('option');option.value=code;option.textContent=name;network.append(option);
  }
  currency.value=defaultPair[0];network.value=defaultPair[1];
  const add=(select,label)=>{const choice=document.createElement('div');choice.className='ap-choice';const heading=document.createElement('span');heading.className='ap-choice-label';heading.textContent=label;choice.append(heading,select);grid.append(choice);};
  add(currency,'Pay with');add(network,'Blockchain network');
  let renderCurrency,renderNetwork;
  function refresh(){
    const allowed=pairs.filter(pair=>pair[0]===currency.value).map(pair=>pair[1]);
    for(const option of network.options)option.disabled=!allowed.includes(option.value);
    if(!allowed.includes(network.value))network.value=allowed[0]||'';
    input.value=currency.value+':'+network.value;
    renderCurrency?.(currency.value,allowed);renderNetwork?.(currency.value,allowed);
  }
  renderCurrency=enhanceSelect(currency,true,root,refresh,base);
  renderNetwork=enhanceSelect(network,false,root,refresh,base);
  currency.addEventListener('change',refresh);network.addEventListener('change',refresh);
  refresh();root.querySelector('.ap-fallback').hidden=true;
}
window.mountAurasPay = function(root, assetBase, pairs) {
  if (!Array.isArray(pairs) || !pairs.length) throw Error('No available AurasPay pairs');
  root.dataset.assetBase = assetBase.replace(/\/?$/, '/');
  root.classList.add('ap-compact-checkout');
  delete root.dataset.initialized;
  root.innerHTML = '<div class="ap-compact-brand"><img alt="AurasPay"><span>Crypto &amp; stablecoins</span></div><div class="ap-fallback"><select aria-label="Payment pair"></select></div><div class="ap-choice-grid"></div><div class="ap-compact-note">Continue to AurasPay to complete your payment.</div>';
  root.querySelector('img').src = root.dataset.assetBase + 'auraspaylogo.webp';
  const input = root.querySelector('select');
  for (const pair of pairs) input.add(new Option(pair.replace(':',' · '), pair));
  init(root);
  return () => {
    const [currency, network] = input.value.split(':');
    return {currency, network};
  };
};
})();
