import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {api} from './api';
import MetroMap from './MetroMap';
import './style.css';

const initial = {description: '', lost_on: '', lost_until: '', station_id: '', station_to_id: '', photo: null, photoDescription: ''};

function emptySearch() {
  return {query: {...initial}, stage: 'describe', results: [], answer: '', saved: null, shown: 8};
}


function submitOnEnter(event, blocked) {
  if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
  event.preventDefault();
  if (!blocked) event.currentTarget.form?.requestSubmit();
}

function Icon({name, size = 22}) {
  const paths = {
    metro: 'M3 19 7 5l5 9 5-9 4 14h-5m-8 0H3',
    search: 'M20 20l-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
    operator: 'M4 14v-3a8 8 0 0 1 16 0v3M4 12h3v6H4zm13 0h3v6h-3zm3 6c0 2-2 3-5 3',
    arrow: 'M5 12h14m-6-6 6 6-6 6',
    camera: 'M3 7h4l2-3h6l2 3h4v13H3zm13 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    box: 'm3 8 9-5 9 5v9l-9 5-9-5zm0 0 9 5 9-5m-9 5v9',
    pin: 'M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 0 1 14 0Zm-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

function Station({stations, value, update, required = true, label = "Станция"}) {
  const lines = {};
  for (const item of stations) (lines[item.line] ||= []).push(item);
  return <label>{label}<select required={required} value={value} onChange={e => update(e.target.value)}>
    <option value="">{required ? "Выберите станцию" : "Любая станция"}</option>
    {Object.entries(lines).map(([line, options]) => <optgroup key={line} label={line}>
      {options.map(s => <option key={s.id} value={s.id}>{s.name} · {s.line}</option>)}
    </optgroup>)}
  </select></label>;
}

function ImageUpload({onReady, waiting, setWaiting, onError}) {
  async function upload(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    setWaiting(true);
    onError('');
    try { onReady(await api('/photo', form)); }
    catch (error) { onError(error.message); }
    finally { setWaiting(false); }
  }
  return <label className="upload">
    <Icon name="camera" size={19}/>{waiting ? 'Обрабатываем фото…' : 'Добавить фото'}
    <input type="file" accept="image/*,.heic,.heif" onChange={upload} disabled={waiting} />
  </label>;
}

function displayDate(value) {
  return new Intl.DateTimeFormat('ru', {day: 'numeric', month: 'long', timeZone: 'UTC'}).format(new Date(value));
}

function ItemCard({item, children}) {
  return <article className="item">
    <div className="item-image">
      {item.photo ? <img src={'/photos/' + item.photo} alt={item.name} /> : <Icon name="box" size={34}/>}
    </div>
    <div className="item-info">
      <h3>{item.name}</h3><p>{item.description}</p>
      {item.parent_name && <p>Найдена внутри: {item.parent_name}</p>}
      <div className="item-place"><Icon name="pin" size={16}/>{item.station} · {displayDate(item.found_on)}</div>
      <small>{item.storage}</small>{children}
    </div>
  </article>;
}

function Search({stations, settings, navigate, state, setState}) {
  const {query, stage, results, answer} = state;
  const patch = (value) => setState(previous => ({...previous, ...value}));
  const change = (values) => setState(previous => ({...previous, query: {...previous.query, ...values}}));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [showMap, setShowMap] = useState(false);
  const {photoDescription, ...formValues} = query;
  const description = [query.description.trim(), photoDescription.trim()].filter(Boolean).join('. ').slice(0, 1200);
  const request = {...formValues, description, ...Object.fromEntries(
    ['lost_on', 'lost_until', 'station_id', 'station_to_id'].map(key => [key, query[key] || null])
  )};
  const stationLabel = id => stations.find(s => s.id === Number(id))?.name;
  const dateLabel = query.lost_on ? [
    displayDate(query.lost_on), query.lost_until && displayDate(query.lost_until)
  ].filter(Boolean).join(' — ') : '';
  const routeLabel = [stationLabel(query.station_id), stationLabel(query.station_to_id)].filter(Boolean).join(' → ');
  const filterLabel = [routeLabel, dateLabel].filter(Boolean).join(' · ');
  function newSearch() {
    setState(emptySearch());
    setError('');
    setNote('');
    setShowMap(false);
  }
  async function next(e) {
    e.preventDefault();
    if (!description) return;
    setError('');
    if (stage === 'describe') {
      if (settings.ai) {
        setBusy(true);
        try {
          const fields = await api('/interpret', {body: query.description.trim() || description});
          const known = id => stations.some(station => station.id === Number(id)) ? String(id) : '';
          change({
            lost_on: fields.lost_on || '', lost_until: fields.lost_on && fields.lost_until || '',
            station_id: known(fields.station_id), station_to_id: known(fields.station_id) && known(fields.station_to_id),
          });
        } catch { /* Пассажир может выбрать станцию и дату вручную. */ }
        finally { setBusy(false); }
      }
      patch({stage: 'details'});
      return;
    }
    setBusy(true);
    try {
      const data = await api('/search', request);
      let reply = '';
      if (data.matches.length && settings.ai) {
        try {
          const response = await api('/reply', request);
          reply = response.answer || '';
        } catch { /* Покажем стандартный текст вместе с карточками. */ }
      }
      patch({results: data.matches, saved: null, answer: reply, stage: 'results', shown: 8});
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function save(connect = false, item = null) {
    setBusy(true);
    try {
      const saved = state.saved || (await api('/requests', request)).id;
      patch({saved});
      if (item) await api('/requests/' + saved + '/messages', {body: 'Хочу уточнить, подходит ли находка №' + item.id + ': ' + item.name + '.'});
      if (connect) navigate('requests', saved);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function received(payload) {
    change({photo: payload.photo, photoDescription: payload.fields?.description || ''});
    setNote(payload.fields ? '' : 'Фото добавлено. Опишите вещь своими словами.');
  }
  return <>
    <header className="page-head"><div className="eyebrow">Поиск в метро</div><h1>Что вы потеряли?</h1>
      <p>Опишите вещь, и мы проверим, есть ли она среди находок.</p></header>
    <section className="panel chat">
      <div className="chat-title"><span className="assistant-icon"><Icon name="metro" size={21}/></span><div><strong>Помощник по поиску</strong><small>Бюро находок метро</small></div></div>
      <div className="transcript" aria-live="polite">
        <div className="bubble">Здравствуйте! Опишите потерянную вещь. Если помните цвет, надпись или другую примету, добавьте её. Можно приложить фото.</div>
        {stage !== 'describe' && <><div className="bubble outgoing">{description}</div>
          {stage === 'details' && <div className="bubble">
            {filterLabel ? 'Проверьте параметры поиска. При необходимости их можно изменить.' :
              'Можно поискать по описанию. Если помните дату или станции, добавьте их для более точного поиска.'}
          </div>}</>}
        {stage === 'results' && <>{filterLabel && <div className="bubble outgoing">{filterLabel}</div>}
          <div className="bubble">{answer || (results.length ? 'Есть возможные совпадения. Посмотрите карточки ниже.' : 'Похожих вещей пока нет. Можно изменить параметры или сохранить заявку.')}</div>
          {results.slice(0, state.shown).map(item => <ItemCard item={item} key={item.id}><button className="text-button" disabled={busy} onClick={() => save(true, item)}>Похоже на моё <Icon name="arrow" size={15}/></button></ItemCard>)}
          {results.length > state.shown && <button className="secondary"
            onClick={() => patch({shown: state.shown + 8})}>Показать ещё · {results.length - state.shown}</button>}
        </>}
      </div>
      {stage !== 'results' ? <form className="composer" onSubmit={next}>
        <label>{stage === 'describe' ? 'Описание вещи' : 'Уточнить описание'}
          <textarea required={!photoDescription.trim()} maxLength="1200" value={query.description} onChange={e => change({description: e.target.value})}
            onKeyDown={e => submitOnEnter(e, busy || uploading)}
            placeholder="Например, чёрный рюкзак с белой надписью" rows={2}/></label>
        {stage === 'details' && <>
          <div className="form-grid search-filters">
            <label>Дата потери<input type="date" value={query.lost_on} max={settings.today}
              onChange={e => change({lost_on: e.target.value, lost_until: query.lost_until >= e.target.value && e.target.value ? query.lost_until : ''})}/></label>
            <label>Конец периода<input type="date" value={query.lost_until} min={query.lost_on || undefined}
              max={settings.today} disabled={!query.lost_on} onChange={e => change({lost_until: e.target.value})}/></label>
            <Station stations={stations} value={query.station_id} required={false} label="Станция отправления"
              update={station_id => change({station_id, station_to_id: station_id ? query.station_to_id : ''})}/>
            <Station stations={query.station_id ? stations : []} value={query.station_to_id} required={false} label="Станция назначения"
              update={station_to_id => change({station_to_id})}/>
          </div>
          <div className="filter-help"><small>Для периода укажите две даты. Для маршрута выберите две станции.</small>
            <button type="button" className="text-button" aria-expanded={showMap} onClick={() => setShowMap(!showMap)}>
              {showMap ? 'Свернуть схему' : 'Показать схему метро'}
            </button></div>
          {showMap && <MetroMap from={query.station_id} to={query.station_to_id}
            selectFrom={station_id => change({station_id})}
            selectTo={station_to_id => change({station_to_id})}
            clearRoute={() => change({station_id: '', station_to_id: ''})}/>}
        </>}
        <div className="actions"><ImageUpload onReady={received} waiting={uploading} setWaiting={setUploading} onError={setError}/>
          <button className="primary" disabled={busy || uploading}>{busy ? 'Подождите…' : stage === 'describe' ? 'Продолжить' : 'Найти вещь'}<Icon name="arrow" size={17}/></button></div>
        {query.photo && <div className="photo-fields">
          <div className="attachment"><img src={'/photos/' + query.photo} alt="Прикреплённое фото"/>
            <button type="button" className="text-button" onClick={() => {change({photo: null, photoDescription: ''}); setNote('');}}>Убрать фото</button>
            {note && <span>{note}</span>}
          </div>
          <label>Описание по фото<textarea maxLength="1200" rows={2} value={photoDescription}
            onChange={e => change({photoDescription: e.target.value})} onKeyDown={e => submitOnEnter(e, busy || uploading)}/></label>
        </div>}
      </form> : <div className="composer"><div className="actions wrap">
        <button className="secondary" onClick={newSearch}>Искать другую вещь</button>
        <button className="secondary" onClick={() => patch({stage: 'details'})}>Изменить параметры</button>
        <button className="secondary" disabled={busy || !!state.saved} onClick={() => save() }>{state.saved ? 'Заявка №' + state.saved + ' сохранена' : 'Сохранить заявку'}</button>
        <button className="primary" disabled={busy} onClick={() => save(true)}><Icon name="operator" size={18}/> Написать оператору</button>
        </div></div>}
      {error && <div className="notice error" role="alert">{error}</div>}
    </section>
  </>;
}

function RequestList({rows, selected, select}) {
  return <div className="request-list">
    {rows.length ? rows.map(row => <button className={'request-row ' + (selected === row.id ? 'selected' : '')} key={row.id} onClick={() => select(row.id)}>
      <small>Заявка №{row.id} · {row.status}</small><strong>{row.description}</strong>
    </button>) : <p className="empty">Заявок пока нет.</p>}
  </div>;
}

function LinkFinding({id, onLinked}) {
  const [items, setItems] = useState(null);
  const [filter, setFilter] = useState('');
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setError(''); setBusy(true);
    try { setItems(await api('/operator/findings')); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function link(e) {
    e.preventDefault();
    if (!selection || busy) return;
    setError(''); setBusy(true);
    try {
      await api('/operator/requests/' + id + '/link', {item_id: Number(selection)});
      await onLinked();
      setItems(null); setSelection(''); setFilter('');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const eligible = (items || []).filter(item =>
    [String(item.id), item.name, item.description, item.station].join(' ').toLowerCase().includes(filter.toLowerCase().trim()));
  return <div className="link-finding">
    {!items ? <button className="secondary" disabled={busy} onClick={load}>Выбрать находку</button> :
      <form className="message-form" onSubmit={link}>
        <label>Поиск по номеру или описанию<input value={filter} onChange={e => {setFilter(e.target.value); setSelection('');}}/></label>
        <label>Находка<select required value={selection} onChange={e => setSelection(e.target.value)}>
          <option value="">{eligible.length ? 'Выберите находку' : 'Совпадений нет'}</option>
          {eligible.map(item => <option key={item.id} value={item.id}>№{item.id} · {item.name} · {item.station}</option>)}
        </select></label>
        <button className="primary" disabled={!selection || busy}>Привязать находку</button>
      </form>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function Thread({id, mode}) {
  const [detail, setDetail] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = '/requests/' + id;
  useEffect(() => {
    let active = true;
    const load = () => api(url + '?mode=' + mode).then(row => { if (active) setDetail(row); })
      .catch(e => { if (active) setError(e.message); });
    load();
    const timer = setInterval(load, 2500);
    return () => {active = false; clearInterval(timer);};
  }, [url, mode]);
  async function send(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setError(''); setBusy(true);
    try {
      await api(url + '/messages?mode=' + mode, {body: text});
      setText('');
      setDetail(await api(url + '?mode=' + mode));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return <section className="panel thread" aria-label="Переписка по заявке">
    {error && <div className="notice error" role="alert">{error}</div>}
    {detail && <>
      <span className="status">{detail.status}</span><h2>Заявка №{id}</h2><p>{detail.description}</p>
      {(detail.lost_on || detail.station) && <dl className="request-filters">
        {detail.lost_on && <div><dt>Дата потери</dt><dd>{detail.lost_on.split('-').reverse().join('.')}{detail.lost_until &&
          ' — ' + detail.lost_until.split('-').reverse().join('.')}</dd></div>}
        {detail.station && <div><dt>{detail.station_to ? 'Маршрут' : 'Станция'}</dt><dd>{detail.station}{detail.station_to && ' → ' + detail.station_to}</dd></div>}
      </dl>}
      {detail.photo && <img className="thumb" src={'/photos/' + detail.photo} alt="Фото пассажира"/>}
      {detail.item && <ItemCard item={detail.item}/>}
      {mode === 'operator' && <LinkFinding id={id} onLinked={async () => setDetail(await api(url + '?mode=operator'))}/>}
      <h3>Переписка</h3>
      {!detail.messages.length && <p className="muted">Сообщений пока нет.</p>}
      {detail.messages.map(message => <div key={message.id} className={'bubble ' + (message.sender === mode ? 'outgoing' : '')}>
        <small>{message.sender === 'operator' ? 'Сотрудник' : 'Пассажир'}</small>{message.body}
      </div>)}
      <form className="message-form" onSubmit={send}><label>Сообщение<textarea value={text} onChange={e => setText(e.target.value)} onKeyDown={e => submitOnEnter(e, busy)} required maxLength="1200" rows={2}/></label>
        <button className="primary" disabled={busy}>Отправить<Icon name="arrow" size={16}/></button></form>
    </>}
  </section>;
}

function Requests({selected, select, navigate}) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => api('/requests').then(setRows).catch(e => setError(e.message));
    load();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, []);
  return <>
    <header className="page-head"><div className="eyebrow">Кабинет пассажира</div><h1>Мои заявки</h1><p>Статусы поиска и переписка с сотрудником.</p></header>
    {error && <p role="alert">{error}</p>}
    <div className="split">
      <section className="panel list-panel"><RequestList rows={rows} selected={selected} select={select}/>
        {!rows.length && <button className="secondary" onClick={() => navigate('search')}>Вернуться к поиску</button>}
      </section>
      {selected && <Thread key={selected} id={selected} mode="passenger"/>}
    </div>
  </>;
}

function Operator({stations, settings, selected, select}) {
  const blank = {name:'', description:'', category:'', color:'', station_id:'', found_on:settings.today,
    location:'В вагоне', storage:'Демонстрационный пункт выдачи', photo:null};
  const [authorized, setAuthorized] = useState(false);
  const [view, setView] = useState(selected ? 'requests' : 'add');
  const [rows, setRows] = useState([]);
  const [items, setItems] = useState([]);
  const [form, setForm] = useState(blank);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const change = (value) => setForm(current => ({...current, ...value}));
  async function refresh() {
    try {
      const requests = await api('/operator/requests');
      setRows(requests);
      setAuthorized(true);
      if (view === 'items') setItems(await api('/operator/findings'));
    } catch (e) {
      if (e.status === 401) setAuthorized(false);
      else setError(e.message);
    }
  }
  useEffect(() => {
    if (selected) setView('requests');
  }, [selected]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 3500);
    return () => clearInterval(timer);
  }, [view]);
  async function login(e) {
    e.preventDefault();
    setError('');
    try { await api('/operator/login', {pin}); await refresh(); }
    catch (e) { setError(e.message); }
  }
  async function save(e) {
    e.preventDefault(); setError(''); setBusy(true);
    try { setResult(await api('/operator/findings', form)); setForm(blank); setNote(''); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  async function link(id) {
    setBusy(true);
    try {
      await api('/operator/requests/' + id + '/link', {item_id: result.item_id});
      select(id); setView('requests'); setResult(null);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  function received(payload) {
    change({photo: payload.photo, ...Object.fromEntries(Object.entries(payload.fields || {}).filter(([, value]) => value))});
    setNote(payload.fields ? 'Проверьте предложенное описание.' : 'Фото добавлено. Заполните описание вручную.');
  }
  return <>
    <header className="page-head"><div className="eyebrow">Рабочее место</div><h1>Экран сотрудника</h1><p>Регистрируйте находки и отвечайте пассажирам.</p></header>
    {error && <div className="notice error" role="alert">{error}</div>}
    {!authorized ? <form className="panel operator-form" onSubmit={login}>
      <label>Код сотрудника<input required type="password" value={pin} onChange={e => setPin(e.target.value)} /></label>
      <button className="primary">Войти</button>
    </form> : <>
      <div className="tabs" aria-label="Разделы сотрудника">
        {Object.entries({add:'Новая находка', requests:'Заявки', items:'Реестр находок'}).map(([value, label]) =>
          <button className={view === value ? 'active' : ''} key={value} onClick={() => {setView(value); if (value !== 'requests') select(null);}}>{label}</button>)}
      </div>
      {view === 'add' && <>
        {result && <section className="panel operator-form">
          <h2>Находка №{result.item_id} сохранена</h2>
          {result.suggestions.length ? <><p>Возможные совпадения с открытыми заявками</p>
            {result.suggestions.map(row => <div className="suggestion" key={row.id}><div><strong>Заявка №{row.id}</strong><p>{row.description}</p></div>
              <button className="secondary" disabled={busy} onClick={() => link(row.id)}>Связать с заявкой</button></div>)}</>
            : <p>Похожих открытых заявок пока нет.</p>}
        </section>}
        <form className="panel operator-form" onSubmit={save}>
          <ImageUpload onReady={received} waiting={uploading} setWaiting={setUploading} onError={setError}/>
          {form.photo && <div className="attachment"><img src={'/photos/' + form.photo} alt="Фото находки"/>
            <button type="button" className="text-button" onClick={() => {change({photo: null}); setNote('');}}>Убрать фото</button>{note}
          </div>}
          <div className="form-grid">
            <label>Название<input required maxLength="120" value={form.name} onChange={e => change({name:e.target.value})}/></label>
            <label>Категория<input required maxLength="120" value={form.category} placeholder="Например, рюкзак" onChange={e => change({category:e.target.value})}/></label>
          </div>
          <label>Цвет<input maxLength="80" value={form.color} onChange={e => change({color:e.target.value})}/></label>
          <label>Описание<textarea required maxLength="1200" rows={3} value={form.description} onChange={e => change({description:e.target.value})}/></label>
          <div className="form-grid">
            <Station stations={stations} value={form.station_id} update={station_id => change({station_id})}/>
            <label>Дата обнаружения<input required type="date" max={settings.today} value={form.found_on} onChange={e => change({found_on:e.target.value})}/></label>
            <label>Где нашли<input required maxLength="120" value={form.location} onChange={e => change({location:e.target.value})}/></label>
            <label>Где хранится<input required maxLength="120" value={form.storage} onChange={e => change({storage:e.target.value})}/></label>
          </div>
          <button className="primary" disabled={busy || uploading}>Сохранить находку <Icon name="arrow" size={17}/></button>
        </form>
      </>}
      {view === 'requests' && <div className="split"><section className="panel list-panel"><RequestList rows={rows} selected={selected} select={select}/></section>
        {selected && <Thread key={selected} id={selected} mode="operator"/>}</div>}
      {view === 'items' && <section className="panel registry">{items.map(item => <ItemCard item={item} key={item.id}/>)}</section>}
    </>}
  </>;
}

function App() {
  function fromHash() {
    const [section, number] = location.hash.slice(1).split('/');
    const page = ['operator', 'requests'].includes(section) ? section : 'search';
    return {page, id: page !== 'search' && /^\d+$/.test(number || '') ? Number(number) : null};
  }
  const [{page, id: selected}, setLocation] = useState(fromHash);
  const [settings, setSettings] = useState(null);
  const [stations, setStations] = useState([]);
  const [error, setError] = useState('');
  const [state, setState] = useState(emptySearch);
  function navigate(next, id = null) {
    setLocation({page: next, id}); location.hash = next + (id ? '/' + id : ''); window.scrollTo(0, 0);
  }
  useEffect(() => {
    Promise.all([api('/session'), api('/stations')]).then(([config, list]) => {setSettings(config); setStations(list);})
      .catch(e => setError(e.message));
    const update = () => setLocation(fromHash());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return <div className="layout">
    <aside className="sidebar">
      <a className="brand" href="#search" onClick={() => navigate('search')}><span className="mark"><Icon name="metro" size={27}/></span><span>Бюро находок<small>Метро</small></span></a>
      <nav aria-label="Разделы">
        {[['search','search','Поиск вещи'], ['requests','list','Мои заявки'], ['operator','operator','Сотрудник']].map(([to, icon, label]) =>
          <button key={to} aria-current={page === to ? 'page' : undefined} className={page === to ? 'current' : ''} onClick={() => navigate(to)}>
            <Icon name={icon} size={20}/><span>{label}</span></button>)}
      </nav>
      <span className="demo">Демонстрационный стенд</span>
    </aside>
    <main>
      {error && <div className="notice error" role="alert">{error}</div>}
      {settings && (page === 'search' ? <Search {...{stations, settings, navigate, state, setState}}/> :
        page === 'requests' ? <Requests selected={selected} select={id => navigate('requests', id)} navigate={navigate}/> :
        <Operator stations={stations} settings={settings} selected={selected} select={id => navigate('operator', id)}/>)}
    </main>
  </div>;
}

createRoot(document.getElementById('root')).render(<App/>);
