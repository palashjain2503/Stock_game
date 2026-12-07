import { useEffect, useMemo, useState } from 'react'
import { useMultiplayer } from './multiplayer/useMultiplayer.js'
import './App.css'

const rupees = (value) => value < 0 ? `-₹${Math.abs(Math.round(value)).toLocaleString('en-IN')}` : `₹${Math.round(value).toLocaleString('en-IN')}`
const money = rupees

function Avatar({ player }) {
  return <span className={`avatar ${player.tone}-avatar`}>{player.avatar}</span>
}

function TablePlayer({ player }) {
  const status = player.left ? 'left the game' : player.connected ? 'connected' : 'reconnecting'
  return <span className={`table-seat ${player.left ? 'left' : player.connected ? 'online' : 'reconnecting'}`} title={`${player.name}: ${status}`}><Avatar player={player} /><i className="table-presence" aria-hidden="true"></i></span>
}

function Brand({ connection }) {
  return <div className="brand"><div className="brand-mark"><span></span><span></span><span></span></div><div><strong>MARKET<span>FLOOR</span></strong><small>THE BOARD GAME</small></div><span className={`connection-state ${connection}`}>{connection === 'connected' ? 'ONLINE' : connection === 'connecting' ? 'CONNECTING' : 'OFFLINE'}</span></div>
}

function MovementCard({ card, selected = true }) {
  const removed = !selected
  return <div className={`movement-card ${card.movement > 0 ? 'gain' : 'loss'} ${removed ? 'removed-card' : ''}`}>
    <span className="card-company">{card.company}</span><strong>{card.movement > 0 ? '+' : ''}{rupees(card.movement)}</strong><small>{removed ? 'REMOVED' : 'STOCK MOVEMENT'}</small>
  </div>
}

function EntryScreen({ multiplayer }) {
  const [mode, setMode] = useState('create')
  const [displayName, setDisplayName] = useState('')
  const [roomCode, setRoomCode] = useState('')
  const [copied, setCopied] = useState(false)
  const { connection, room, session, busy, errorMessage, createRoom, joinRoom, request, leaveRoom, dismissError } = multiplayer

  async function submit(event) {
    event.preventDefault()
    if (mode === 'create') await createRoom(displayName)
    else await joinRoom(displayName, roomCode)
  }

  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(room.code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      dismissError()
    }
  }

  if (room?.status === 'waiting') {
    const connectedHumans = room.players.filter((player) => player.connected).length
    const isHost = room.hostId === session?.playerId
    return <main className="app-shell entry-shell">
      <header className="topbar"><Brand connection={connection} /></header>
      <section className="lobby-layout">
        <div className="lobby-intro"><span className="eyebrow">PRIVATE TABLE <span>•</span> MULTIPLAYER</span><h1>Your table is<br /><em>taking shape.</em></h1><p>Share the room code with your opponents. The host can start once two players are connected.</p></div>
        <section className="panel lobby-card"><div className="panel-heading"><div><span className="section-kicker">WAITING ROOM</span><h2>Room lobby</h2></div><span className="round-live"><i></i> OPEN</span></div><div className="room-code-block"><span>ROOM CODE</span><strong>{room.code}</strong><button type="button" onClick={copyRoomCode}>{copied ? 'Copied' : 'Copy code'}</button></div><div className="lobby-player-list">{room.players.map((player) => <div className="lobby-player" key={player.id}><span className={`avatar ${player.tone}-avatar`}>{player.avatar}</span><div><strong>{player.name}{player.id === session?.playerId ? ' (you)' : ''}</strong><small>{player.isHost ? 'HOST' : 'PLAYER'}</small></div><span className={player.connected ? 'ready-state' : 'offline-state'}>{player.connected ? 'Connected' : 'Reconnecting'}</span></div>)}{Array.from({ length: Math.max(0, room.capacity - room.players.length) }, (_, index) => <div className="lobby-player empty-seat" key={`seat-${index}`}><span className="empty-avatar">+</span><div><strong>Open seat</strong><small>SHARE THE ROOM CODE</small></div><span>Waiting</span></div>)}</div>{errorMessage && <p className="form-error">{errorMessage}</p>}<button type="button" className="confirm-button lobby-start" disabled={!isHost || connectedHumans < room.minimumPlayers || busy} onClick={() => request('startGame')}>{isHost ? connectedHumans >= room.minimumPlayers ? 'Start game →' : `Need ${room.minimumPlayers - connectedHumans} more player` : 'Waiting for host'}</button><button type="button" className="text-button leave-room" onClick={leaveRoom}>Leave room</button></section>
      </section>
    </main>
  }

  return <main className="app-shell entry-shell">
    <header className="topbar"><Brand connection={connection} /></header>
    <section className="lobby-layout entry-layout">
      <div className="lobby-intro"><span className="eyebrow">PRIVATE TABLE <span>•</span> AUTUMN SESSION</span><h1>Make your<br /><em>market move.</em></h1><p>Invite friends to a private table and build your portfolio together. Every table shares one live market.</p><div className="entry-facts"><span><b>07</b> stocks</span><i></i><span><b>10</b> rounds</span><i></i><span><b>6</b> seats</span></div></div>
      <section className="panel entry-card"><div className="entry-tabs"><button className={mode === 'create' ? 'active' : ''} onClick={() => { setMode('create'); dismissError() }}>Create room</button><button className={mode === 'join' ? 'active' : ''} onClick={() => { setMode('join'); dismissError() }}>Join room</button></div><form onSubmit={submit}><label htmlFor="display-name">DISPLAY NAME</label><input id="display-name" maxLength={24} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="How should we call you?" />{mode === 'join' && <><label htmlFor="room-code">SIX-DIGIT ROOM CODE</label><input id="room-code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={roomCode} onChange={(event) => setRoomCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" /></>}{errorMessage && <p className="form-error">{errorMessage}</p>}<button className="confirm-button" type="submit" disabled={busy || connection !== 'connected'}>{busy ? 'Connecting…' : mode === 'create' ? 'Create private room →' : 'Join table →'}</button></form><p className="entry-hint">{connection === 'connected' ? 'Rooms support 2–6 human players. There are no bot seats.' : connection === 'misconfigured' ? 'Set VITE_BACKEND_URL to your deployed multiplayer server.' : 'Connecting securely to the multiplayer server…'}</p></section>
    </section>
  </main>
}

function GovernanceChoice({ game, request }) {
  const [selections, setSelections] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const options = game.resolutionChoices || []
  const role = game.resolutionChoiceRole
  async function submit() {
    setSubmitting(true)
    setSubmitError('')
    try {
      const result = await request(role === 'Director' ? 'chooseDirectorRemovals' : 'chooseChairmanRemovals', { selections })
      if (!result?.ok) setSubmitError(result?.message || 'The server could not apply these choices. Try again.')
    } catch (error) {
      setSubmitError(error.message || 'The server could not apply these choices. Try again.')
    }
    finally { setSubmitting(false) }
  }
  return <div className="overlay governance-overlay" role="dialog" aria-modal="true"><section className="resolution-modal director-dialog"><div className="resolution-kicker"><span className="pulse"></span> {role.toUpperCase()} PRIVILEGE</div><h2>{role === 'Director' ? 'Choose a card to remove' : 'Choose revealed cards'}</h2><p>{role === 'Director' ? 'All your cards for each company you direct are shown below. Remove at most one per company, or keep all of them.' : 'Choose one revealed card for each company you chair, from any player’s hand, or keep all.'}</p>{options.map((option) => <section className="director-choice" key={option.stockId}><div className="director-choice-heading"><strong>{option.stockName}</strong><button className={!selections[option.stockId] ? 'keep-card selected' : 'keep-card'} type="button" disabled={submitting} onClick={() => { setSubmitError(''); setSelections((current) => ({ ...current, [option.stockId]: null })) }}>Keep all</button></div><div className="director-card-options">{option.cards.map((card) => <button type="button" className={`director-card-option ${selections[option.stockId] === card.id ? 'selected' : ''}`} key={card.id} disabled={submitting} onClick={() => { setSubmitError(''); setSelections((current) => ({ ...current, [option.stockId]: card.id })) }}><span>{role === 'Chairman' && card.ownerName ? card.ownerName : card.company}</span><strong>{card.movement > 0 ? '+' : ''}{rupees(card.movement)}</strong><small>{selections[option.stockId] === card.id ? 'WILL REMOVE' : 'REMOVE THIS CARD'}</small></button>)}</div></section>)}{submitError && <p className="form-error governance-error" role="alert">{submitError}</p>}<button className="next-round" type="button" disabled={submitting} onClick={submit}>{submitting ? 'Applying…' : Object.values(selections).filter(Boolean).length ? 'Apply removals' : 'Keep all · continue'} <span aria-hidden="true">→</span></button></section></div>
}

function RoundModal({ game, request, standings, leaveRoom }) {
  const [secondsLeft, setSecondsLeft] = useState(15)
  const changes = game.resolution?.changes || []
  const players = game.players
  const winner = players.find((entry) => entry.id === game.winnerId)
  useEffect(() => {
    if (!game.resolutionReadyAt || game.phase === 'finished') return undefined
    const timer = setInterval(() => setSecondsLeft(Math.max(0, Math.ceil((game.resolutionReadyAt - Date.now()) / 1000))), 250)
    return () => clearInterval(timer)
  }, [game.resolutionReadyAt, game.phase])

  if (game.phase === 'finished') {
    return <div className="overlay final-results-overlay" role="dialog" aria-modal="true" aria-labelledby="final-results-title">
      <section className="resolution-modal final-results-modal">
        <div className="winner-confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, index) => <i key={index} />)}</div>
        <div className="resolution-kicker"><span className="pulse"></span> GAME COMPLETE</div>
        <div className="final-winner-hero">
          <div className="winner-medal" aria-hidden="true">♛</div>
          <span>CHAMPION</span>
          <h1>{winner?.name || 'Winner'}</h1>
          <p>The market has closed. Here are the final standings.</p>
        </div>
        <div className="final-standings-heading"><h2 id="final-results-title">Final standings</h2><span>NET WORTH</span></div>
        <div className="final-standing-list">{standings.map((entry, index) => <div className={`final-standing-row ${entry.id === game.winnerId ? 'final-standing-winner' : ''}`} key={entry.id} style={{ '--rank-index': index }}>
          <span className="final-standing-rank">{String(index + 1).padStart(2, '0')}</span><Avatar player={entry} />
          <div className="final-standing-player"><strong>{entry.name}{entry.id === game.winnerId && <small>WINNER</small>}</strong><span>{money(entry.cash)} cash · {money(entry.holdingsValue)} invested</span></div>
          <strong className="final-standing-net-worth">{money(entry.netWorth)}</strong>
        </div>)}</div>
        <button className="final-home-button" type="button" onClick={leaveRoom}>Exit to home <span aria-hidden="true">→</span></button>
      </section>
    </div>
  }

  return <div className="overlay" role="dialog" aria-modal="true"><section className="resolution-modal"><div className="resolution-kicker"><span className="pulse"></span>ROUND {game.round} RESOLVED</div><h2>The market has spoken.</h2><p>{`${game.resolution?.revealedCardCount ?? game.handsRevealed?.flat().length ?? 0} player cards were considered; ${game.resolution?.removedCardIds?.length || 0} removed by company privileges. The remaining ${game.resolutionDeckCount} deck cards did not affect prices.`}</p>{game.handsRevealed && <div className="revealed-hands">{game.handsRevealed.map((hand, index) => <div className="revealed-hand" key={players[index].id}><span>{players[index].name} · {hand.length} cards</span><div>{hand.map((card) => <MovementCard key={card.id} card={card} selected={!game.resolution?.removedCardIds?.includes(card.id)} />)}</div></div>)}</div>}<div className="movement-list">{changes.map((change) => <div className="movement" key={change.stockId}><strong>{change.name}</strong><span>{rupees(change.opening)}</span><b className={change.movement >= 0 ? 'positive' : 'negative'}>{change.movement >= 0 ? '+' : ''}{rupees(change.movement)}</b><span>→</span><strong>{rupees(change.closing)}</strong></div>)}</div><p className="wait-for-host">Next round starts automatically in {secondsLeft} seconds.</p><button className="next-round" onClick={() => request('continueRound')}>Skip wait · continue now <span aria-hidden="true">→</span></button></section></div>
}
function GameScreen({ multiplayer }) {
  const { room, session, request, leaveRoom, errorMessage } = multiplayer
  const game = room.game
  const player = game.players.find((entry) => entry.id === session.playerId)
  const currentPlayer = game.players.find((entry) => entry.id === game.currentPlayerId)
  const [selectedStockId, setSelectedStockId] = useState('tata')
  const [tradeSide, setTradeSide] = useState('buy')
  const [quantity, setQuantity] = useState(1000)
  const [positionPlayerId, setPositionPlayerId] = useState(player.id)
  const [copied, setCopied] = useState(false)
  const [rightRailCollapsed, setRightRailCollapsed] = useState(false)
  const [mobileTab, setMobileTab] = useState('market')
  const companies = game.companies
  const selectedStock = companies.find((stock) => stock.id === selectedStockId) || companies[0]
  const positionPlayer = game.players.find((entry) => entry.id === positionPlayerId) || player
  const positionValue = companies.reduce((sum, stock) => sum + stock.price * (positionPlayer.holdings[stock.id] || 0), 0)
  const standings = useMemo(() => game.players.map((entry) => {
    const holdingsValue = companies.reduce((sum, stock) => sum + stock.price * (entry.holdings[stock.id] || 0), 0)
    return { ...entry, holdingsValue, netWorth: entry.cash + holdingsValue }
  }).sort((a, b) => b.netWorth - a.netWorth), [companies, game.players])
  const selectedCost = selectedStock.price * quantity
  const maxQuantity = tradeSide === 'buy' ? Math.floor(player.cash / Math.max(1, selectedStock.price) / 1000) * 1000 : player.holdings[selectedStock.id] || 0
  const isMyTurn = game.phase === 'playing' && game.currentPlayerId === player.id
  const currentPlayerTurn = currentPlayer ? Math.floor(game.turnsTaken / game.players.length) + 1 : 3

  async function copyCode() {
    try { await navigator.clipboard.writeText(room.code); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch { /* Clipboard permissions may be unavailable in embedded browsers. */ }
  }

  function trade() {
    return request('trade', { side: tradeSide, stockId: selectedStock.id, quantity })
  }

  const governanceWait = ['directorChoice', 'chairmanChoice'].includes(game.phase) && !game.resolutionChoices
  const resolutionVisible = ['resolution', 'finished'].includes(game.phase)

  const renderMarketCard = (company) => {
    const change = company.price - company.previous
    const shares = player.holdings[company.id] || 0
    const role = game.governance[company.id]?.chairmanId === player.id ? 'C' : game.governance[company.id]?.directorId === player.id ? 'D' : null
    return <article className={`company-card ${selectedStockId === company.id ? 'selected' : ''}`} key={company.id} onClick={() => setSelectedStockId(company.id)}>
      <div className="card-top"><div className="company-identity"><span className="company-logo" style={{ backgroundColor: company.color }}>{company.name[0]}</span><div><h3>{company.name} {role && <i className={`position-role-marker ${role === 'C' ? 'chairman-role' : 'director-role'}`}>{role}</i>}</h3><span>OPEN {rupees(company.opening)} <i>·</i> {company.cards} CARDS</span></div></div><span className="stock-range">±{rupees(company.maxMove)}</span></div>
      <div className="price-line"><div><span className="price">{rupees(company.price)}</span><span className={`change ${change >= 0 ? 'positive' : 'negative'}`}>{change >= 0 ? '↗' : '↘'} {change >= 0 ? '+' : ''}{rupees(change)} this round</span></div><span className="price-mark">{company.previous === company.price ? 'OPEN' : 'LIVE'}</span></div>
      <div className="metrics"><div><span>OPENING</span><b>{rupees(company.opening)}</b></div><div><span>PREV CLOSE</span><b>{rupees(company.previous)}</b></div><div><span>SUPPLY</span><b>{company.supply.toLocaleString('en-IN')}</b></div><div><span>YOU OWN</span><b className={shares ? 'own' : ''}>{shares.toLocaleString('en-IN')}</b></div></div>
      <div className="card-actions"><button className="buy-button" onClick={(event) => { event.stopPropagation(); setSelectedStockId(company.id); setTradeSide('buy') }}>Buy</button><button className="sell-button" onClick={(event) => { event.stopPropagation(); setSelectedStockId(company.id); setTradeSide('sell') }}>Sell</button></div>
    </article>
  }

  return <main className={`app-shell game-shell mobile-tab-${mobileTab} ${rightRailCollapsed ? 'right-rail-collapsed' : ''}`}>
    <header className="topbar"><Brand connection={multiplayer.connection} /><div className="game-meta"><span className="live-dot"></span><span>ROOM {room.code}</span><i></i><span>ROUND {game.round} / 10</span></div><div className="top-actions"><button className={`panel-toggle ${rightRailCollapsed ? 'collapsed' : ''}`} onClick={() => setRightRailCollapsed((value) => !value)} aria-expanded={!rightRailCollapsed} aria-controls="player-side-panels"><span className="panel-toggle-icon" aria-hidden="true"><i></i><i></i></span><span>{rightRailCollapsed ? 'Show panels' : 'Hide panels'}</span></button><button className="icon-button room-copy" aria-label="Copy room code" onClick={copyCode}>{copied ? '✓' : '▢'}</button><Avatar player={player} /><button className="leave-game" onClick={leaveRoom}>Leave</button></div></header>
    <section className="game-header"><div className="title-block"><div className="eyebrow">PRIVATE TABLE <span>•</span> ROOM {room.code}</div><h1>Round {game.round} <em>/ 10</em></h1><p>{currentPlayer ? `${currentPlayer.name}'s turn · Turn ${currentPlayerTurn} of ${game.turnsPerPlayer}` : 'Round actions complete'}</p></div><div className="round-status"><div className="turns"><span>{currentPlayer ? `${currentPlayer.name.toUpperCase()}'S TURN` : 'ROUND ACTIONS COMPLETE'}</span><b>Turn {Math.min(currentPlayerTurn, game.turnsPerPlayer)} <small>/ {game.turnsPerPlayer}</small></b><div className="progress"><span style={{ width: `${(game.turnsTaken / game.totalTurns) * 100}%` }}></span></div><p><strong>{game.totalTurns - game.turnsTaken}</strong> turns remaining this round</p></div><div className="players-at-table"><span className="muted-label">AT THE TABLE</span><div className="face-stack">{game.players.map((entry) => <TablePlayer key={entry.id} player={entry} />)}</div>{game.players.some((entry) => entry.left) && <span className="left-players-note">Left: {game.players.filter((entry) => entry.left).map((entry) => entry.name).join(", ")}</span>}<span className="current-player">{currentPlayer?.name || 'Resolution'}</span></div></div></section>
    {errorMessage && <button className="game-notice" onClick={multiplayer.dismissError}>{errorMessage}<span>×</span></button>}
    <nav className="mobile-game-tabs" aria-label="Game sections">{[['market', 'Market'], ['trade', 'Trade'], ['positions', 'Positions'], ['standings', 'Standings']].map(([tab, label]) => <button key={tab} type="button" className={mobileTab === tab ? 'active' : ''} aria-current={mobileTab === tab ? 'page' : undefined} onClick={() => setMobileTab(tab)}>{label}</button>)}</nav>    <div className="board-layout"><section className="market-column"><section className="panel my-cards-panel"><div className="panel-heading"><div><span className="section-kicker">PRIVATE HAND</span><h2>MY CARDS <span>10 AUTO-COMMITTED</span></h2></div><span className="card-lock">LOCKED HAND</span></div><p className="cards-explainer">These are your private stock movement cards. All players' cards are revealed and combined at the end of the round to determine next round's stock prices.</p><div className="my-cards-grid">{game.myCards.map((card) => <MovementCard key={card.id} card={card} />)}</div><div className="auto-commit-note">Cards automatically committed at round start · all {game.humanCount} players</div></section>
      <div className="section-heading"><div><span className="section-kicker">THE EXCHANGE</span><h2>Market board <span>07 assets</span></h2></div><span className="deck-counter">{game.resolutionDeckCount + game.players.length * 10} MOVEMENT CARDS</span></div><div className="market-grid">{companies.slice(0, 3).map(renderMarketCard)}</div><div className="market-grid market-grid-collapsed">{companies.map(renderMarketCard)}</div><div className="market-footer"><span><i className="pulse"></i> Market open</span><span>Server-authoritative prices · {game.turnsTaken} / 9 actions</span><span>Reserve: {game.resolutionDeckCount} cards</span></div></section>
      <aside className="side-column" id="player-side-panels"><section className="panel trade-panel"><div className="panel-heading"><div><span className="section-kicker">MAKE YOUR MOVE</span><h2>Trade desk</h2></div><span className="turn-badge">{isMyTurn ? 'YOUR TURN' : 'WAITING'}</span></div><label className="trade-stock-label" htmlFor="trade-stock">STOCK</label><select className="trade-stock-select" id="trade-stock" value={selectedStockId} onChange={(event) => setSelectedStockId(event.target.value)}>{companies.map((company) => <option value={company.id} key={company.id}>{company.name} · {rupees(company.price)}</option>)}</select><div className="trade-selected"><span className="company-logo" style={{ backgroundColor: selectedStock.color }}>{selectedStock.name[0]}</span><div><strong>{selectedStock.name}</strong><span>{rupees(selectedStock.price)} / share</span></div></div><div className="trade-tabs"><button className={tradeSide === 'buy' ? 'active' : ''} onClick={() => setTradeSide('buy')}>BUY</button><button className={tradeSide === 'sell' ? 'active sell-active' : ''} onClick={() => setTradeSide('sell')}>SELL</button></div><div className="quantity-label"><label htmlFor="trade-quantity">QUANTITY</label><span>Blocks of 1,000</span></div><div className="quantity-input"><button aria-label="Decrease quantity" onClick={() => setQuantity(Math.max(1000, quantity - 1000))}>−</button><input id="trade-quantity" type="number" step="1000" min="1000" value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} /><button aria-label="Increase quantity" onClick={() => setQuantity(quantity + 1000)}>+</button></div><div className="trade-summary"><div><span>{tradeSide === 'buy' ? 'ESTIMATED COST' : 'ESTIMATED PROCEEDS'}</span><strong>{money(selectedCost)}</strong></div><div><span>{tradeSide === 'buy' ? 'AVAILABLE CASH' : 'AVAILABLE SHARES'}</span><strong>{tradeSide === 'buy' ? money(player.cash) : `${(player.holdings[selectedStock.id] || 0).toLocaleString('en-IN')} shares`}</strong></div></div>{selectedStock.price === 0 && tradeSide === 'buy' && <p className="trade-warning">This stock is at ₹0 and cannot be purchased.</p>}<button className="confirm-button" disabled={!isMyTurn || (tradeSide === 'buy' && selectedStock.price === 0)} onClick={trade}>{isMyTurn ? tradeSide === 'buy' ? 'Confirm buy →' : 'Confirm sell →' : 'Waiting for your turn'}</button><button className="pass-button primary-pass" disabled={!isMyTurn} onClick={() => request('passTurn')}><span className="pass-icon">⇥</span> Pass this turn <span className="pass-key">SPACE</span></button><div className="limits"><span>MAX {tradeSide === 'buy' ? 'AFFORDABLE' : 'SELLABLE'} <b>{maxQuantity.toLocaleString('en-IN')} shares</b></span><span>FEE <b>0.0%</b></span></div><section className="governance-status"><span>YOUR COMPANY ROLES</span>{companies.some((stock) => game.governance[stock.id]?.chairmanId === player.id || game.governance[stock.id]?.directorId === player.id) ? companies.flatMap((stock) => game.governance[stock.id]?.chairmanId === player.id ? <b className="chairman-role" key={stock.id}>{stock.name} · Chairman</b> : game.governance[stock.id]?.directorId === player.id ? <b className="director-role" key={stock.id}>{stock.name} · Director</b> : []) : <small>Own 50,000+ shares to become a Director.</small>}</section></section>
        <section className="panel portfolio-panel"><div className="panel-heading"><div><span className="section-kicker">PLAYER POSITIONS</span><h2>Positions</h2></div><div className="position-heading-actions"><span className="position-value">{money(positionValue)}</span></div></div><div className="position-toggle">{game.players.map((entry) => <button key={entry.id} className={positionPlayerId === entry.id ? 'active' : ''} onClick={() => setPositionPlayerId(entry.id)}><Avatar player={entry} />{entry.id === player.id ? 'Mine' : entry.name}</button>)}</div><div className="position-cash"><span>CASH AVAILABLE</span><strong>{money(positionPlayer.cash)}</strong></div><div className="positions-table"><div className="positions-head"><span>STOCK</span><span>SHARES OWNED</span><span>CURRENT VALUE</span></div>{companies.map((company) => { const shares = positionPlayer.holdings[company.id] || 0; return <div className="position-row" key={company.id}><span><i className="mini-logo" style={{ backgroundColor: company.color }}>{company.name[0]}</i>{company.name}</span><b>{shares.toLocaleString('en-IN')}</b><strong>{money(company.price * shares)}</strong></div> })}</div></section>
        <section className="panel standings-panel"><div className="panel-heading"><div><span className="section-kicker">THE TABLE</span><h2>Standings</h2></div><span className="round-live"><i></i> LIVE</span></div>{standings.map((entry, index) => <div className={`standing ${entry.id === player.id ? 'is-you' : ''} ${entry.left ? 'left-player' : ''}`} key={entry.id}><span className="rank">0{index + 1}</span><Avatar player={entry} /><div><strong>{entry.name}</strong><small className={entry.left ? 'left-status' : entry.id === room.hostId ? 'host-status' : ''}>{entry.left ? 'Left the game' : `${entry.id === room.hostId ? 'Host · ' : ''}${entry.connected ? 'Connected' : 'Reconnecting'}`}</small></div><div className="standing-value"><b>{money(entry.netWorth)}</b><small>{money(entry.holdingsValue)} held</small></div></div>)}</section>
        <section className="panel history-panel"><div className="panel-heading"><div><span className="section-kicker">RECENT ACTIVITY</span><h2>Trade history</h2></div></div>{game.history.length ? game.history.slice(0, 5).map((item) => <div className="history-item" key={item.id}><span className={`history-icon ${item.type}`}>{item.type === 'buy' ? '↗' : item.type === 'sell' ? '↘' : '·'}</span><div><strong>{item.type === 'pass' ? `${item.playerName} passed` : `${item.playerName} ${item.type === 'buy' ? 'bought' : 'sold'} ${item.stockId?.toUpperCase()}`}</strong><small>{item.quantity ? `${item.quantity.toLocaleString('en-IN')} shares` : 'Turn complete'}</small></div>{item.amount ? <b>{money(item.amount)}</b> : null}</div>) : <p className="empty-history">No trades this game yet.</p>}</section>
      </aside>
      <div className="market-grid market-grid-lower">{companies.slice(3).map(renderMarketCard)}</div>
    </div>
    {game.resolutionChoices && <GovernanceChoice key={`${game.phase}-${game.currentPlayerId}-${game.round}`} game={game} request={request} />}
    {governanceWait && <div className="overlay" role="status"><section className="resolution-modal"><div className="resolution-kicker"><span className="pulse"></span> GOVERNANCE PRIVILEGE</div><h2>{game.phase === 'directorChoice' ? 'Director choice in progress' : 'Chairman choice in progress'}</h2><p>Another player is completing a private company privilege. Cards will be revealed when the existing game rules allow it.</p></section></div>}
    {resolutionVisible && <RoundModal game={game} request={request} standings={standings} leaveRoom={leaveRoom} />}
  </main>
}

function MultiplayerApp() {
  const multiplayer = useMultiplayer()
  if (!multiplayer.room?.game) return <EntryScreen multiplayer={multiplayer} />
  return <GameScreen multiplayer={multiplayer} />
}

export default MultiplayerApp
