import React, {useEffect, useRef, useState} from 'react';
import {api} from './api';

const x = station => (station.lng - 37.1) * 950;
const y = station => (56 - station.lat) * 1050;
const edgeKey = (a, b) => a < b ? a + '-' + b : b + '-' + a;
const normalized = text => text.toLowerCase().replaceAll('ё', 'е').trim();

function bounds(stations, padding) {
  const horizontal = stations.map(x);
  const vertical = stations.map(y);
  const left = Math.min(...horizontal);
  const right = Math.max(...horizontal);
  const top = Math.min(...vertical);
  const bottom = Math.max(...vertical);
  const width = Math.max(105, right - left + padding * 2);
  const height = Math.max(75, bottom - top + padding * 2);
  return {x: (left + right - width) / 2, y: (top + bottom - height) / 2, width, height};
}

function layoutLabels(stations, frame, font, markers, pathIds) {
  const within = (value, min, max) => value >= min && value <= max;
  const visible = stations.filter(station => within(x(station), frame.x, frame.x + frame.width) &&
    within(y(station), frame.y, frame.y + frame.height));
  const order = station => markers.has(station.id) ? 0 : pathIds.has(station.id) ? 1 : 2;
  const labels = [];
  const overlaps = (a, b) => a.left < b.left + b.width && a.left + a.width > b.left &&
    a.top < b.top + b.height && a.top + a.height > b.top;
  for (const station of visible.sort((a,b) => order(a) - order(b))) {
    const sx = x(station), sy = y(station);
    const priority = order(station);
    const size = priority === 0 ? font * 1.2 : font;
    const width = size * (.58 * station.name.length + .7);
    const height = size * 1.24;
    const gap = font * (priority === 0 ? 1.1 : .75);
    const offsets = [
      [gap, -height / 2], [-width - gap, -height / 2],
      [gap, -height - gap * .5], [-width - gap, -height - gap * .5],
      [gap, gap * .5], [-width - gap, gap * .5],
      [-width / 2, -height - gap], [-width / 2, gap],
    ];
    const positions = offsets.map(([dx,dy]) => ({left: sx + dx, top: sy + dy, width, height}));
    const position = positions.find(box => {
      if (!within(box.left, frame.x, frame.x + frame.width - width) ||
          !within(box.top, frame.y, frame.y + frame.height - height)) return false;
      if (labels.some(label => overlaps(label, box))) return false;
      return !visible.some(other => other.id !== station.id &&
        overlaps(box, {left:x(other)-font*.25, top:y(other)-font*.25, width:font*.5, height:font*.5}));
    });
    if (position) labels.push({...position, station, size, priority});
  }
  return labels;
}

export default function MetroMap({from, to, selectFrom, selectTo, clearRoute}) {
  const [network, setNetwork] = useState(null);
  const [mode, setMode] = useState('official');
  const [viewport, setViewport] = useState({width: 800, height: 500});
  const mapElement = useRef(null);
  const [path, setPath] = useState([]);
  const [view, setView] = useState(null);
  const [endpoint, setEndpoint] = useState(from ? 'to' : 'from');
  const [hovered, setHovered] = useState(null);
  const [filter, setFilter] = useState('');
  const [nearby, setNearby] = useState([]);
  const [mapError, setMapError] = useState('');
  const [routeError, setRouteError] = useState('');
  const drag = useRef(null);
  const didDrag = useRef(false);

  useEffect(() => {
    let active = true;
    api('/metro-map').then(data => { if (active) setNetwork(data); })
      .catch(error => { if (active) setMapError(error.message); });
    return () => {active = false;};
  }, []);
  useEffect(() => {
    let active = true;
    setPath([]);
    setRouteError('');
    if (from && to) api('/metro-route?start=' + from + '&end=' + to)
      .then(data => {
        if (active) {
          setPath(data);
          if (data.length) setView(bounds(data, 32));
        }
      })
      .catch(error => { if (active) setRouteError(error.message); });
    return () => {active = false;};
  }, [from, to]);

  const stations = network?.stations || [];
  const byId = new Map(stations.map(station => [station.id, station]));
  const overview = network ? bounds(stations, 23) : null;
  const frame = view || overview;
  const scale = frame ? overview.width / frame.width : 1;
  const pathIds = new Set(path.map(station => station.id));
  const pathEdges = new Set(path.slice(1).map((station, i) => edgeKey(path[i].id, station.id)));
  const found = filter.trim() ? stations.filter(station => normalized(
    station.name + ' ' + station.line
  ).includes(normalized(filter))).slice(0, 6) : [];
  useEffect(() => {
    const svg = mapElement.current;
    if (!svg || mode !== 'picker') return;
    const resize = new ResizeObserver(([entry]) => setViewport({
      width: entry.contentRect.width || 800, height: entry.contentRect.height || 500,
    }));
    resize.observe(svg);
    return () => resize.disconnect();
  }, [network, mode]);

  const stationOptions = filter.trim() ? found : nearby;
  const markers = new Set([Number(from), Number(to), hovered].filter(id => byId.has(id)));

  const font = frame ? Math.max(frame.width / viewport.width, frame.height / viewport.height) * 11 : 0;
  const labels = mode === 'picker' && frame ? layoutLabels(stations, frame, font, markers, pathIds) : [];

  function pick(id) {
    if (endpoint === 'from' || !from) {
      selectFrom(String(id));
      setEndpoint('to');
    } else {
      selectTo(String(id));
    }
    setFilter('');
    setNearby([]);
  }

  function pickOnMap(event, station) {
    if (didDrag.current) return;
    const transform = event.currentTarget.ownerSVGElement.getScreenCTM();
    const radius = (event.pointerType === 'touch' ? 16 : 12) / (transform?.a || 1);
    const distance = candidate => Math.hypot(x(candidate) - x(station), y(candidate) - y(station));
    const candidates = stations.filter(candidate => distance(candidate) <= radius)
      .sort((a, b) => distance(a) - distance(b));
    if (candidates.length <= 1) {
      pick(station.id);
      return;
    }
    setFilter('');
    setNearby(candidates);
  }

  function zoom(factor) {
    if (!frame) return;
    if ((factor > 1 && scale >= 6) || (factor < 1 && scale <= 1)) return;
    const width = frame.width / factor;
    const height = frame.height / factor;
    setView({width, height, x: frame.x + (frame.width - width) / 2,
      y: frame.y + (frame.height - height) / 2});
  }

  function startDrag(event) {
    didDrag.current = false;
    const transform = event.currentTarget.getScreenCTM();
    if (!transform || !view || scale <= 1 || event.button > 0) return;
    drag.current = {pointer: event.pointerId, x: event.clientX, y: event.clientY,
      units: 1 / transform.a, view};
  }

  function moveDrag(event) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!didDrag.current && Math.hypot(dx, dy) < 6) return;
    if (!didDrag.current) event.currentTarget.setPointerCapture(event.pointerId);
    didDrag.current = true;
    setHovered(null);
    const nextX = start.view.x - dx * start.units;
    const nextY = start.view.y - dy * start.units;
    setView({...start.view,
      x: Math.max(overview.x - start.view.width * .7, Math.min(overview.x + overview.width - start.view.width * .3, nextX)),
      y: Math.max(overview.y - start.view.height * .7, Math.min(overview.y + overview.height - start.view.height * .3, nextY)),
    });
  }

  function drawEdge([a, b, transfer], highlighted) {
    const start = byId.get(a);
    const end = byId.get(b);
    return <line key={edgeKey(a, b)} x1={x(start)} y1={y(start)} x2={x(end)} y2={y(end)}
      vectorEffect="non-scaling-stroke" stroke={transfer ? '#626b7e' : start.color}
      strokeWidth={highlighted ? 5 : transfer ? 1.2 : 2}
      strokeDasharray={transfer ? '3 3' : undefined}
      opacity={highlighted ? 1 : path.length ? .46 : .88}/>;
  }

  return <section className="network-map" aria-label="Схема метро">
    <div className="map-top"><strong>Схема метро</strong><a href="https://transport.mos.ru/metro/map" target="_blank" rel="noreferrer">Официальная схема ↗</a></div>
    <div className="map-endpoints" aria-label="Режим схемы">
      <button type="button" className="secondary" aria-pressed={mode === 'official'}
        onClick={() => setMode('official')}>Официальная схема</button>
      <button type="button" className="secondary" aria-pressed={mode === 'picker'}
        onClick={() => setMode('picker')}>Выбрать станции для поиска</button>
    </div>
    {mode === 'official' ? <>
      <iframe className="official-metro-frame" title="Официальная схема Москвы: метро, МЦК и МЦД"
        src="https://www.mosmetro.ru/metro-map/?transport=1" loading="lazy"
        referrerPolicy="no-referrer" />
      <p className="map-guide">Для заполнения заявки откройте «Выбрать станции для поиска».</p>
    </> : <>
    <div className="map-endpoints" aria-label="Какая станция выбирается">
      <button type="button" className="secondary" aria-pressed={endpoint === 'from'} onClick={() => setEndpoint('from')}>
        Откуда{byId.has(Number(from)) ? ' · ' + byId.get(Number(from)).name : ''}
      </button>
      <button type="button" className="secondary" aria-pressed={endpoint === 'to'} disabled={!from} onClick={() => setEndpoint('to')}>
        Куда{byId.has(Number(to)) ? ' · ' + byId.get(Number(to)).name : ''}
      </button>
      {(from || to) && <button type="button" className="text-button" onClick={() => {
        clearRoute(); setEndpoint('from'); setView(null); setFilter(''); setHovered(null); setNearby([]);
      }}>Сбросить маршрут</button>}
    </div>
    <label className="map-find">Найти станцию на схеме
      <input type="search" placeholder="Например, Арбатская" value={filter} onChange={e => {setFilter(e.target.value); setNearby([]);}}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (found.length === 1) pick(found[0].id);
          }
        }}/>
    </label>
    {nearby.length > 0 && <p className="map-guide">Здесь несколько станций. Выберите нужную линию.</p>}
    {(filter.trim() || nearby.length > 0) && <div className="map-options" aria-label="Найденные станции">
      {stationOptions.map(station => <button key={station.id} type="button" onClick={() => pick(station.id)}>
        <span style={{background: station.color}}/>{station.name}<small>{station.line}</small>
      </button>)}
      {!stationOptions.length && <small>Станция не найдена.</small>}
    </div>}
    {mapError && <p role="alert">{mapError}</p>}
    {frame && <div className="map-viewport">
      <div className="map-zoom">
        <button type="button" aria-label="Приблизить схему" onClick={() => zoom(1.55)} disabled={scale >= 6}>+</button>
        <button type="button" aria-label="Отдалить схему" onClick={() => zoom(1 / 1.55)} disabled={scale <= 1}>−</button>
        <button type="button" onClick={() => setView(null)}>Вся схема</button>
        {path.length > 0 && <button type="button" onClick={() => setView(bounds(path, 32))}>К маршруту</button>}
      </div>
      <svg ref={mapElement} viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`}
        className={scale > 1.03 ? 'is-zoomed' : ''} aria-label="Выбор станций на схеме метро"
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => {drag.current = null;}}
        onPointerCancel={() => {drag.current = null;}} onPointerLeave={() => setHovered(null)}>
        <g pointerEvents="none">
          {network.edges.map(edge => drawEdge(edge, false))}
          {network.edges.filter(([a,b]) => pathEdges.has(edgeKey(a,b))).map(edge => drawEdge(edge, true))}
        </g>
        {stations.map(station => {
          const selected = pathIds.has(station.id);
          const isEndpoint = station.id === Number(from) || station.id === Number(to);
          const radius = (isEndpoint ? 6 : selected ? 4 : 2.8) / Math.max(1, scale * .68);
          return <g key={station.id} className="map-station" role="button"
            aria-label={station.name + ' · ' + station.line} tabIndex={-1}
            onPointerEnter={() => {if (!didDrag.current) setHovered(station.id);}}
            onClick={event => pickOnMap(event, station)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(station.id); }}}
            transform={`translate(${x(station)} ${y(station)})`}>
            <circle r={radius + 2.8 / Math.max(1, scale)} fill="transparent" />
            <circle r={radius} fill={isEndpoint ? station.color : '#fff'} stroke={station.color}
              vectorEffect="non-scaling-stroke" strokeWidth={isEndpoint ? 2.4 : 1.5} />
            <title>{station.name} · {station.line}</title>
          </g>;
        })}
        <g>{labels.map(label => {
          const {station, left, top, width, height, size, priority} = label;
          return <g key={station.id} className={'map-label' + (priority < 2 ? ' priority' : '')}
            onClick={() => { if (!didDrag.current) pick(station.id); }}>
            <rect x={left} y={top} width={width} height={height} fill="transparent"/>
            <text pointerEvents="none" x={left + size * .24} y={top + size * .94}
              fontSize={size} className="map-station-label">{station.name}</text>
            <title>{station.name} · {station.line}</title>
          </g>;
        })}</g>
      </svg>
    </div>}
    <p className="map-guide" aria-live="polite">
      {path.length ? path[0].name + ' → ' + path[path.length - 1].name :
        endpoint === 'from' || !from ? 'Выберите станцию отправления.' : 'Выберите станцию назначения.'}
    </p>
    {routeError && <p role="alert">{routeError}</p>}
    {path.length > 0 && <ol className="route-stations">{path.map((station, index) => {
      const transfer = index > 0 && path[index - 1].line !== station.line;
      return <li key={station.id} style={{'--line-color': station.color}}>{station.name}
        {transfer && <small>Пересадка на {station.line}</small>}
      </li>;
    })}</ol>}
    </>}
  </section>;
}
