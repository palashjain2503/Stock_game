import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import './App.css'

const ROUND_START_CASH = 800000
const CASH_REPLENISHMENT_ROUNDS = 3

const STOCKS = [
  { id: 'tata', name: 'Tata', opening: 35, cards: 12, maxMove: 15, color: '#f3a55d' },
  { id: 'ongc', name: 'ONGC', opening: 40, cards: 12, maxMove: 15, color: '#79d6c3' },
  { id: 'adani', name: 'Adani', opening: 50, cards: 12, maxMove: 15, color: '#78a8f4' },
  { id: 'infosys', name: 'Infosys', opening: 55, cards: 16, maxMove: 20, color: '#b3d27a' },
  { id: 'sbi', name: 'SBI', opening: 60, cards: 20, maxMove: 25, color: '#cc9af2' },
  { id: 'ril', name: 'RIL', opening: 80, cards: 20, maxMove: 25, color: '#eb8d9f' },
  { id: 'nifty', name: 'Nifty', opening: 120, cards: 40, maxMove: 30, color: '#e4cb72' },
]

const PLAYERS = [
  { id: 'you', name: 'You', role: 'Human player', avatar: 'YO', tone: 'you', cash: ROUND_START_CASH, holdings: {} },
  { id: 'bot1', name: 'Bot Player 1', role: 'Hidden cards', avatar: 'B1', tone: 'coral', cash: ROUND_START_CASH, holdings: { tata: 1000, infosys: 2000, nifty: 1000 } },
  { id: 'bot2', name: 'Bot Player 2', role: 'Hidden cards', avatar: 'B2', tone: 'violet', cash: ROUND_START_CASH, holdings: { ongc: 2000, sbi: 1000, ril: 1000 } },
]

export function generateMovementDeck() {
  const deck = []
  STOCKS.forEach((stock) => {
    const steps = stock.id === 'nifty'
      ? [30, 25, 20, 15, 10, 5, -5, -10, -15, -20]
      : Array.from({ length: stock.maxMove / 5 }, (_, index) => stock.maxMove - index * 5).flatMap((step) => [step, -step])
    steps.forEach((movement) => {
      const copies = stock.id === 'nifty' ? 4 : 2
      for (let copy = 0; copy < copies; copy += 1) deck.push({ id: `${stock.id}-${movement}-${copy}`, stockId: stock.id, company: stock.name, movement })
    })
  })
  return deck
}

export function shuffleDeck(deck) {
  const shuffled = [...deck]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }
  return shuffled
}

export function dealRoundCards() {
  const shuffled = shuffleDeck(generateMovementDeck())
  return { hands: [shuffled.slice(0, 10), shuffled.slice(10, 20), shuffled.slice(20, 30)], resolutionDeck: shuffled.slice(30), deckSize: shuffled.length, usedCards: 30 }
}

export function aggregateMovements(hands, removedCardIds = new Set()) {
  return hands.flat().filter((card) => !removedCardIds.has(card.id)).reduce((totals, card) => ({ ...totals, [card.stockId]: (totals[card.stockId] || 0) + card.movement }), {})
}

export function clockwisePlayerOrder(round) {
  const startIndex = (round - 1) % PLAYERS.length
  return [...PLAYERS.slice(startIndex), ...PLAYERS.slice(0, startIndex)].map((player) => player.id)
}

export function calculateGovernance(players, order, chairmanReachedAt = {}) {
  const priority = new Map(order.map((playerId, index) => [playerId, index]))
  const select = (eligible) => eligible.sort((left, right) => right.shares - left.shares || priority.get(left.id) - priority.get(right.id))[0]?.id || null

  return Object.fromEntries(STOCKS.map((stock) => {
    const holdings = players.map((player) => ({ id: player.id, shares: player.holdings[stock.id] || 0 }))
    const chairmanCandidates = holdings.filter((entry) => entry.shares >= 100000)
    const chairmanId = [...chairmanCandidates].sort((left, right) => (chairmanReachedAt[stock.id]?.[left.id] ?? Number.MAX_SAFE_INTEGER) - (chairmanReachedAt[stock.id]?.[right.id] ?? Number.MAX_SAFE_INTEGER) || right.shares - left.shares || priority.get(left.id) - priority.get(right.id))[0]?.id || null
    const directorId = select(holdings.filter((entry) => entry.id !== chairmanId && entry.shares >= 50000))
    return [stock.id, { chairmanId, directorId }]
  }))
}

export function governanceTiebreaks(players, order) {
  const priority = new Map(order.map((playerId, index) => [playerId, index]))
  const choose = (entries) => [...entries].sort((left, right) => right.shares - left.shares || priority.get(left.id) - priority.get(right.id))
  const ties = []
  STOCKS.forEach((stock) => {
    const holdings = players.map((player) => ({ id: player.id, shares: player.holdings[stock.id] || 0 }))
    ;[['Chairman', holdings.filter((entry) => entry.shares >= 100000)], ['Director', holdings.filter((entry) => entry.shares >= 50000 && entry.shares < 100000)]].forEach(([role, eligible]) => {
      const ranked = choose(eligible)
      if (ranked.length > 1 && ranked[0].shares === ranked[1].shares) ties.push({ companyId: stock.id, role, shares: ranked[0].shares, winnerId: ranked[0].id, order: [...order] })
    })
  })
  return ties
}

function removeDirectorCards(hands, governance, skippedPlayerIds = new Set()) {
  const removed = []
  Object.entries(governance).forEach(([companyId, roles]) => {
    if (!roles.directorId || skippedPlayerIds.has(roles.directorId)) return
    const playerIndex = PLAYERS.findIndex((player) => player.id === roles.directorId)
    const card = hands[playerIndex].find((entry) => entry.stockId === companyId)
    if (card) removed.push({ ...card, by: roles.directorId, role: 'Director' })
  })
  return removed
}

function removeChairmanCards(hands, governance, alreadyRemoved, skippedPlayerIds = new Set()) {
  const removedIds = new Set(alreadyRemoved.map((card) => card.id))
  const removed = []
  Object.entries(governance).forEach(([companyId, roles]) => {
    if (!roles.chairmanId || skippedPlayerIds.has(roles.chairmanId)) return
    const card = hands.flat().filter((entry) => entry.stockId === companyId && !removedIds.has(entry.id)).sort((left, right) => Math.abs(right.movement) - Math.abs(left.movement))[0]
    if (card) {
      removedIds.add(card.id)
      removed.push({ ...card, by: roles.chairmanId, role: 'Chairman' })
    }
  })
  return removed
}

const rupees = (value) => value < 0 ? `-₹${Math.abs(Math.round(value)).toLocaleString('en-IN')}` : `₹${Math.round(value).toLocaleString('en-IN')}`
const money = rupees

function Icon({ children }) { return <span className="icon" aria-hidden="true">{children}</span> }
function Avatar({ player }) { return <span className={`avatar ${player.tone}-avatar`}>{player.avatar}</span> }
function MovementCard({ card }) {
  return <div className={`movement-card ${card.movement > 0 ? 'gain' : 'loss'}`}><span className="card-company">{card.company}</span><strong>{card.movement > 0 ? '+' : ''}{rupees(card.movement)}</strong><small>STOCK MOVEMENT</small></div>
}

function TradeStockSelect({ companies, selectedId, onSelect }) {
  const [target, setTarget] = useState(null)

  useEffect(() => {
    setTarget(document.querySelector('.trade-panel'))
  }, [])

  if (!target) return null
  return createPortal(<select className="trade-stock-select" value={selectedId} onChange={(event) => onSelect(event.target.value)} aria-label="Select stock to trade">{companies.map((company) => <option value={company.id} key={company.id}>{company.name} · {rupees(company.price)}</option>)}</select>, target)
}

function GovernanceStatus({ companies, governance, playerId }) {
  const [target, setTarget] = useState(null)
  useEffect(() => setTarget(document.querySelector('.trade-panel')), [])
  if (!target) return null
  const roles = companies.flatMap((company) => {
    const companyRoles = governance[company.id]
    if (companyRoles.chairmanId === playerId) return [{ company, title: 'Chairman' }]
    if (companyRoles.directorId === playerId) return [{ company, title: 'Director' }]
    return []
  })
  return createPortal(<div className="governance-status"><span>YOUR COMPANY ROLES</span>{roles.length ? roles.map(({ company, title }) => <b key={company.id} className={title === 'Chairman' ? 'chairman-role' : 'director-role'}>{company.name} · {title}</b>) : <small>Own 50,000+ shares to become a Director.</small>}</div>, target)
}

function PositionRoleMarkers({ companies, governance, playerId }) {
  const [targets, setTargets] = useState([])
  useEffect(() => setTargets(Array.from(document.querySelectorAll('.position-row > span:first-child'))), [])
  return <>{companies.map((company, index) => {
    const role = governance[company.id].chairmanId === playerId ? 'C' : governance[company.id].directorId === playerId ? 'D' : null
    return role && targets[index] ? createPortal(<i className={`position-role-marker ${role === 'C' ? 'chairman-role' : 'director-role'}`} title={role === 'C' ? 'Chairman' : 'Director'}>{role}</i>, targets[index]) : null
  })}</>
}

function DirectorRemovalDialog({ options, onConfirm }) {
  const [selections, setSelections] = useState({})
  return createPortal(<div className="overlay governance-overlay" role="dialog" aria-modal="true"><div className="resolution-modal director-dialog"><div className="resolution-kicker"><span className="pulse"></span> DIRECTOR PRIVILEGE</div><h2>Remove movement cards</h2><p>Before cards are revealed, choose at most one matching card for each company you direct. Select “Keep all” to decline that company’s privilege.</p>{options.map(({ company, cards }) => <section className="director-choice" key={company.id}><strong>{company.name} · Director</strong><div>{cards.map((card) => <button className={selections[company.id] === card.id ? 'selected' : ''} key={card.id} onClick={() => setSelections((current) => ({ ...current, [company.id]: card.id }))}>{card.movement > 0 ? '+' : ''}{rupees(card.movement)}</button>)}<button className={!selections[company.id] ? 'selected keep-card' : 'keep-card'} onClick={() => setSelections((current) => ({ ...current, [company.id]: null }))}>Keep all</button></div></section>)}<button className="next-round" onClick={() => onConfirm(options.flatMap(({ cards }) => cards.filter((card) => Object.values(selections).includes(card.id))))}>Reveal cards <Icon>→</Icon></button></div></div>, document.body)
}

function ChairmanRemovalDialog({ options, onConfirm }) {
  const [selections, setSelections] = useState({})
  return createPortal(<div className="overlay governance-overlay" role="dialog" aria-modal="true"><div className="resolution-modal director-dialog"><div className="resolution-kicker"><span className="pulse"></span> CHAIRMAN PRIVILEGE</div><h2>Remove revealed cards</h2><p>All movement cards are now revealed. Choose one card for each company you chair, from any player’s hand, or keep all cards.</p>{options.map(({ company, cards }) => <section className="director-choice" key={company.id}><strong>{company.name} · Chairman</strong><div>{cards.map((card) => <button className={selections[company.id] === card.id ? 'selected' : ''} key={card.id} onClick={() => setSelections((current) => ({ ...current, [company.id]: card.id }))}>{card.ownerName}: {card.movement > 0 ? '+' : ''}{rupees(card.movement)}</button>)}<button className={!selections[company.id] ? 'selected keep-card' : 'keep-card'} onClick={() => setSelections((current) => ({ ...current, [company.id]: null }))}>Keep all</button></div></section>)}<button className="next-round" onClick={() => onConfirm(options.flatMap(({ cards }) => cards.filter((card) => Object.values(selections).includes(card.id))))}>Apply resolution <Icon>→</Icon></button></div></div>, document.body)
}

function App() {
  const initialDeal = useMemo(() => dealRoundCards(), [])
  const [round, setRound] = useState(1)
  const [turnsTaken, setTurnsTaken] = useState(0)
  const [companies, setCompanies] = useState(STOCKS.map((stock) => ({ ...stock, price: stock.opening, previous: stock.opening, supply: 200000 })))
  const [players, setPlayers] = useState(PLAYERS)
  const [hands, setHands] = useState(initialDeal.hands)
  const [resolutionDeck, setResolutionDeck] = useState(initialDeal.resolutionDeck)
  const [resolutionOpen, setResolutionOpen] = useState(false)
  const [finalResults, setFinalResults] = useState(false)
  const [selectedId, setSelectedId] = useState('tata')
  const [tradeType, setTradeType] = useState('buy')
  const [quantity, setQuantity] = useState(1000)
  const [history, setHistory] = useState([])
  const [notice, setNotice] = useState('')
  const [positionPlayerId, setPositionPlayerId] = useState('you')
  const [rightRailCollapsed, setRightRailCollapsed] = useState(false)
  const [governance, setGovernance] = useState(() => calculateGovernance(PLAYERS, clockwisePlayerOrder(1)))
  const [, setGovernanceAudit] = useState([])
  const [roundRemovals, setRoundRemovals] = useState([])
  const [chairmanReachedAt, setChairmanReachedAt] = useState({})
  const [tradeSequence, setTradeSequence] = useState(0)
  const [directorRemovalOptions, setDirectorRemovalOptions] = useState(null)
  const [chairmanRemovalOptions, setChairmanRemovalOptions] = useState(null)
  const [pendingDirectorRemovals, setPendingDirectorRemovals] = useState([])

  const selected = companies.find((company) => company.id === selectedId)
  const player = players[0]
  const currentPlayer = PLAYERS[turnsTaken % 3]
  const positionPlayer = players.find((entry) => entry.id === positionPlayerId) || player
  const portfolioValue = companies.reduce((sum, company) => sum + company.price * (player.holdings[company.id] || 0), 0)
  const positionValue = companies.reduce((sum, company) => sum + company.price * (positionPlayer.holdings[company.id] || 0), 0)
  const netWorth = player.cash + portfolioValue
  const selectedCost = selected.price * quantity
  const maxQuantity = tradeType === 'buy' ? Math.floor(player.cash / selected.price / 1000) * 1000 : player.holdings[selectedId] || 0
  const deck = useMemo(() => generateMovementDeck(), [])
  const movementTotals = useMemo(() => aggregateMovements(hands, new Set(roundRemovals.map((card) => card.id))), [hands, roundRemovals])
  const standings = useMemo(() => players.map((entry) => {
    const holdings = companies.reduce((sum, company) => sum + company.price * (entry.holdings[company.id] || 0), 0)
    return { ...entry, holdings, netWorth: entry.cash + holdings }
  }).sort((a, b) => b.netWorth - a.netWorth), [players, companies])

  const completeTurn = (governanceAtTurnEnd = governance) => {
    if (turnsTaken >= 9 || resolutionOpen || finalResults) return
    const rolesForResolution = governanceAtTurnEnd?.nativeEvent ? governance : governanceAtTurnEnd
    const nextTurns = turnsTaken + 3
    setNotice(`You, Bot Player 1, and Bot Player 2 completed turn ${(Math.floor(turnsTaken / 3) + 1)} of 3.`)
    if (nextTurns === 9) {
      resolveRound(rolesForResolution)
      return
    }
    setTurnsTaken(nextTurns)
  }

  const resolveRound = (rolesAtResolution = governance) => {
    const options = Object.entries(rolesAtResolution).flatMap(([companyId, roles]) => {
      if (roles.directorId !== player.id) return []
      const cards = hands[0].filter((card) => card.stockId === companyId)
      return cards.length ? [{ company: companies.find((company) => company.id === companyId), cards }] : []
    })
    if (options.length) {
      setDirectorRemovalOptions(options)
      return
    }
    finishResolution([], rolesAtResolution)
  }

  const finishResolution = (playerDirectorRemovals, rolesAtResolution = governance) => {
    // Director privileges resolve from private hands before the reveal. Chairman
    // privileges then resolve from the remaining revealed cards.
    const directorRemovals = [...removeDirectorCards(hands, rolesAtResolution, new Set([player.id])), ...playerDirectorRemovals.map((card) => ({ ...card, by: player.id, role: 'Director' }))]
    const alreadyRemoved = new Set(directorRemovals.map((card) => card.id))
    const options = Object.entries(rolesAtResolution).flatMap(([companyId, roles]) => {
      if (roles.chairmanId !== player.id) return []
      const cards = hands.flatMap((hand, playerIndex) => hand.filter((card) => card.stockId === companyId && !alreadyRemoved.has(card.id)).map((card) => ({ ...card, ownerName: PLAYERS[playerIndex].name })))
      return cards.length ? [{ company: companies.find((company) => company.id === companyId), cards }] : []
    })
    if (options.length) {
      setPendingDirectorRemovals(directorRemovals)
      setDirectorRemovalOptions(null)
      setChairmanRemovalOptions(options)
      return
    }
    completeResolution(directorRemovals, [], rolesAtResolution)
  }

  const completeResolution = (directorRemovals, playerChairmanRemovals, rolesAtResolution = governance) => {
    const chairmanRemovals = [...removeChairmanCards(hands, rolesAtResolution, directorRemovals, new Set([player.id])), ...playerChairmanRemovals.map((card) => ({ ...card, by: player.id, role: 'Chairman' }))]
    const removals = [...directorRemovals, ...chairmanRemovals]
    const totals = aggregateMovements(hands, new Set(removals.map((card) => card.id)))
    setRoundRemovals(removals)
    setDirectorRemovalOptions(null)
    setChairmanRemovalOptions(null)
    setPendingDirectorRemovals([])
    setCompanies((current) => current.map((company) => ({ ...company, previous: company.price, price: Math.max(0, company.price + (totals[company.id] || 0)), supply: Math.max(0, company.supply - 5000) })))
    setResolutionOpen(true)
  }

  const confirmTrade = () => {
    if (!quantity || quantity % 1000 !== 0) return setNotice('Quantity must be in blocks of 1,000 shares.')
    if (tradeType === 'buy' && selected.price === 0) return setNotice('This stock is at ₹0 and cannot be purchased.')
    if (tradeType === 'buy' && selectedCost > player.cash) return setNotice('Not enough cash for this trade.')
    if (tradeType === 'buy' && quantity > selected.supply) return setNotice('Not enough supply remains.')
    if (tradeType === 'sell' && quantity > (player.holdings[selectedId] || 0)) return setNotice('You cannot sell more than you own.')
    setCompanies((current) => current.map((company) => company.id === selectedId ? { ...company, supply: company.supply - (tradeType === 'buy' ? quantity : -quantity) } : company))
    const nextPlayers = players.map((entry, index) => index === 0 ? { ...entry, cash: entry.cash + (tradeType === 'buy' ? -selectedCost : selectedCost), holdings: { ...entry.holdings, [selectedId]: (entry.holdings[selectedId] || 0) + (tradeType === 'buy' ? quantity : -quantity) } } : entry)
    const nextTradeSequence = tradeSequence + 1
    const previousShares = player.holdings[selectedId] || 0
    const nextShares = nextPlayers[0].holdings[selectedId] || 0
    const nextChairmanReachedAt = { ...chairmanReachedAt, [selectedId]: { ...chairmanReachedAt[selectedId] } }
    if (previousShares >= 100000 && nextShares < 100000) delete nextChairmanReachedAt[selectedId][player.id]
    if (previousShares < 100000 && nextShares >= 100000) nextChairmanReachedAt[selectedId][player.id] = nextTradeSequence
    const nextGovernance = calculateGovernance(nextPlayers, clockwisePlayerOrder(round), nextChairmanReachedAt)
    setPlayers(nextPlayers)
    setGovernance(nextGovernance)
    setChairmanReachedAt(nextChairmanReachedAt)
    setTradeSequence(nextTradeSequence)
    setGovernanceAudit((current) => [...current, { round, order: clockwisePlayerOrder(round), tieBreaks: governanceTiebreaks(nextPlayers, clockwisePlayerOrder(round)), afterTrade: { companyId: selectedId, governance: nextGovernance[selectedId] } }])
    setHistory((current) => [{ type: tradeType, company: selected.name, quantity, amount: selectedCost }, ...current])
    setNotice(`${tradeType === 'buy' ? 'Bought' : 'Sold'} ${quantity.toLocaleString('en-IN')} ${selected.name}.`)
    completeTurn(nextGovernance)
  }

  const startNextRound = () => {
    const nextDeal = dealRoundCards()
    const nextRound = round + 1
    setHands(nextDeal.hands)
    setResolutionDeck(nextDeal.resolutionDeck)
    setRoundRemovals([])
    setCompanies((current) => current.map((company) => ({ ...company, opening: company.price })))
    if (nextRound <= CASH_REPLENISHMENT_ROUNDS) {
      setPlayers((current) => current.map((entry) => ({ ...entry, cash: entry.cash + ROUND_START_CASH })))
    }
    setTurnsTaken(0)
    setRound(nextRound)
    setGovernance(calculateGovernance(players, clockwisePlayerOrder(nextRound), chairmanReachedAt))
    setGovernanceAudit((current) => [...current, { round: nextRound, order: clockwisePlayerOrder(nextRound), tieBreaks: governanceTiebreaks(players, clockwisePlayerOrder(nextRound)), afterSetup: true }])
    setResolutionOpen(false)
    setNotice(nextRound <= CASH_REPLENISHMENT_ROUNDS ? `Round ${nextRound} is live. ₹800,000 replenished for every player.` : `Round ${nextRound} is live. New private cards dealt.`)
  }

  const continueRound = () => round === 10 ? setFinalResults(true) : startNextRound()

  return <main className={`app-shell ${rightRailCollapsed ? 'right-rail-collapsed' : ''}`}>
    <button className="rail-toggle" onClick={() => setRightRailCollapsed((value) => !value)} aria-label={rightRailCollapsed ? 'Expand player panels' : 'Collapse player panels'}>{rightRailCollapsed ? '↙ Show panels' : '↗ Hide panels'}</button>
    <TradeStockSelect companies={companies} selectedId={selectedId} onSelect={(value) => { setSelectedId(value); setQuantity(1000); setNotice('') }} />
    <GovernanceStatus companies={companies} governance={governance} playerId={player.id} />
    <PositionRoleMarkers companies={companies} governance={governance} playerId={positionPlayer.id} />
    {directorRemovalOptions && <DirectorRemovalDialog options={directorRemovalOptions} onConfirm={finishResolution} />}
    {chairmanRemovalOptions && <ChairmanRemovalDialog options={chairmanRemovalOptions} onConfirm={(removals) => completeResolution(pendingDirectorRemovals, removals)} />}
    <header className="topbar"><div className="brand"><div className="brand-mark"><span></span><span></span><span></span></div><div><strong>MARKET<span>FLOOR</span></strong><small>THE BOARD GAME</small></div></div><div className="game-meta"><span className="live-dot"></span><span>TABLE 04</span><i></i><span>ROUND {round} / 10</span></div><div className="top-actions"><button className="icon-button" aria-label="Open notifications">◌</button><Avatar player={player} /></div></header>
    <section className="game-header"><div className="title-block"><div className="eyebrow">PRIVATE TABLE <span>•</span> AUTUMN SESSION</div><h1>Round {round} <em>/ 10</em></h1><p>{currentPlayer.name}'s turn · Sequence {turnsTaken + 1} of 9</p></div><div className="round-status"><div className="turns"><span>{currentPlayer.name.toUpperCase()}'S TURN</span><b>Turn {Math.floor(turnsTaken / 3) + 1} <small>/ 3</small></b><div className="progress"><span style={{ width: `${(turnsTaken / 9) * 100}%` }}></span></div><p><strong>{9 - turnsTaken}</strong> turns remaining this round</p></div><div className="players-at-table"><span className="muted-label">AT THE TABLE</span><div className="face-stack">{players.map((entry) => <Avatar key={entry.id} player={entry} />)}</div><span className="current-player">{currentPlayer.name}</span></div></div></section>
    <div className="board-layout"><section className="market-column"><div className="section-heading"><div><span className="section-kicker">THE EXCHANGE</span><h2>Market board <span>07 assets</span></h2></div><span className="deck-counter">{deck.length} MOVEMENT CARDS</span></div><div className="market-grid">{companies.map((company) => { const change = company.price - company.previous; const owned = player.holdings[company.id] || 0; return <article className={`company-card ${selectedId === company.id ? 'selected' : ''}`} key={company.id} onClick={() => setSelectedId(company.id)}><div className="card-top"><div className="company-identity"><span className="company-logo" style={{ backgroundColor: company.color }}>{company.name.slice(0, 1)}</span><div><h3>{company.name}</h3><span>OPEN {rupees(company.opening)} <i>•</i> {company.cards} CARDS</span></div></div><span className="stock-range">±{rupees(company.maxMove)}</span></div><div className="price-line"><div><span className="price">{rupees(company.price)}</span><span className={`change ${change >= 0 ? 'positive' : 'negative'}`}>{change >= 0 ? '↗' : '↘'} {change >= 0 ? '+' : ''}{rupees(change)} this round</span></div><span className="price-mark">{company.previous === company.price ? 'OPEN' : 'LIVE'}</span></div><div className="metrics"><div><span>OPENING</span><b>{rupees(company.opening)}</b></div><div><span>PREV CLOSE</span><b>{rupees(company.previous)}</b></div><div><span>SUPPLY</span><b>{company.supply.toLocaleString('en-IN')}</b></div><div><span>YOU OWN</span><b className={owned ? 'own' : ''}>{owned.toLocaleString('en-IN')}</b></div></div><div className="card-actions"><button className="buy-button" onClick={(event) => { event.stopPropagation(); setSelectedId(company.id); setTradeType('buy') }}>Buy</button><button className="sell-button" onClick={(event) => { event.stopPropagation(); setSelectedId(company.id); setTradeType('sell') }}>Sell</button></div></article> })}</div><div className="market-footer"><span><i className="pulse"></i> Market open</span><span>Prices change only after all 9 turns</span><span>Market deck: {resolutionDeck.length} cards held back</span></div><section className="panel my-cards-panel"><div className="panel-heading"><div><span className="section-kicker">PRIVATE HAND</span><h2>MY CARDS <span>10 dealt</span></h2></div><span className="card-lock">LOCKED HAND</span></div><p className="cards-explainer">These are your private stock movement cards. All players' cards are revealed and combined at the end of the round to determine next round's stock prices.</p><div className="my-cards-grid">{hands[0].map((card) => <MovementCard card={card} key={card.id} />)}</div></section></section><aside className="side-column"><section className="panel trade-panel"><div className="panel-heading"><div><span className="section-kicker">MAKE YOUR MOVE</span><h2>Trade desk</h2></div><span className="turn-badge">{currentPlayer.id === 'you' ? 'YOUR TURN' : 'BOT TURN'}</span></div><div className="trade-selected"><span className="company-logo" style={{ backgroundColor: selected.color }}>{selected.name.slice(0, 1)}</span><div><strong>{selected.name}</strong><span>{rupees(selected.price)} / share</span></div></div><div className="trade-tabs"><button className={tradeType === 'buy' ? 'active' : ''} onClick={() => setTradeType('buy')}>BUY</button><button className={tradeType === 'sell' ? 'active sell-active' : ''} onClick={() => setTradeType('sell')}>SELL</button></div><div className="quantity-label"><label htmlFor="quantity">QUANTITY</label><span>Blocks of 1,000</span></div><div className="quantity-input"><button aria-label="Decrease quantity" onClick={() => setQuantity(Math.max(1000, quantity - 1000))}>−</button><input id="quantity" type="number" step="1000" min="1000" value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} /><button aria-label="Increase quantity" onClick={() => setQuantity(quantity + 1000)}>+</button></div><div className="trade-summary"><div><span>{tradeType === 'buy' ? 'ESTIMATED COST' : 'ESTIMATED PROCEEDS'}</span><strong>{money(selectedCost)}</strong></div><div><span>{tradeType === 'buy' ? 'AVAILABLE CASH' : 'AVAILABLE SHARES'}</span><strong>{tradeType === 'buy' ? money(player.cash) : `${(player.holdings[selectedId] || 0).toLocaleString('en-IN')} shares`}</strong></div></div>{notice && <div className="notice">{notice}</div>}<button className="confirm-button" onClick={confirmTrade} disabled={currentPlayer.id !== 'you'}>{currentPlayer.id === 'you' ? `${tradeType === 'buy' ? 'Confirm buy' : 'Confirm sell'} →` : 'Waiting for bot turns'}</button><button className="pass-button primary-pass" onClick={completeTurn} disabled={currentPlayer.id !== 'you'}><span className="pass-icon">⇥</span> Pass this turn <span className="pass-key">SPACE</span></button><div className="limits"><span>MAX {tradeType === 'buy' ? 'AFFORDABLE' : 'SELLABLE'} <b>{maxQuantity.toLocaleString('en-IN')} shares</b></span><span>FEE <b>0.0%</b></span></div></section><section className="panel portfolio-panel"><div className="panel-heading"><div><span className="section-kicker">PLAYER POSITIONS</span><h2>Positions</h2></div><span className="position-value">{money(positionValue)}</span></div><div className="position-toggle">{players.map((entry) => <button key={entry.id} className={positionPlayerId === entry.id ? 'active' : ''} onClick={() => setPositionPlayerId(entry.id)}><Avatar player={entry} />{entry.name === 'You' ? 'Mine' : entry.name.replace('Bot Player ', 'Bot ')}</button>)}</div><div className="positions-table"><div className="positions-head"><span>STOCK</span><span>SHARES OWNED</span><span>CURRENT VALUE</span></div>{companies.map((company) => { const shares = positionPlayer.holdings[company.id] || 0; return <div className="position-row" key={company.id}><span><i className="mini-logo" style={{ backgroundColor: company.color }}>{company.name.slice(0, 1)}</i>{company.name}</span><b>{shares.toLocaleString('en-IN')}</b><strong>{money(company.price * shares)}</strong></div> })}</div></section><section className="panel standings-panel"><div className="panel-heading"><div><span className="section-kicker">THE TABLE</span><h2>Standings</h2></div><span className="round-live"><i></i> LIVE</span></div>{standings.map((entry, index) => <div className={`standing ${entry.id === 'you' ? 'is-you' : ''}`} key={entry.id}><span className="rank">0{index + 1}</span><Avatar player={entry} /><div><strong>{entry.name}</strong><small>{entry.role}</small></div><div className="standing-value"><b>{money(entry.netWorth)}</b><small>{money(entry.holdings)} held</small></div></div>)}</section><section className="panel history-panel"><div className="panel-heading"><div><span className="section-kicker">RECENT ACTIVITY</span><h2>Trade history</h2></div></div>{history.length === 0 ? <p className="empty-history">No trades this round.</p> : history.slice(0, 3).map((item, index) => <div className="history-item" key={`${item.company}-${index}`}><span className={`history-icon ${item.type}`}>{item.type === 'buy' ? '↗' : '↘'}</span><div><strong>{item.type === 'buy' ? 'Bought' : 'Sold'} {item.company}</strong><small>{item.quantity.toLocaleString('en-IN')} shares</small></div><b>{item.type === 'buy' ? '-' : '+'}{money(item.amount)}</b></div>)}</section></aside></div>
    {resolutionOpen && <div className="overlay" role="dialog" aria-modal="true"><div className="resolution-modal"><div className="resolution-kicker"><span className="pulse"></span> ROUND {round} RESOLUTION</div><h2>All cards revealed.</h2><p>30 player cards were combined. The remaining {resolutionDeck.length} cards did not affect this resolution.</p><div className="reveal-strip"><div><strong>YOU</strong><span>10 cards</span></div><div><strong>BOT 1</strong><span>10 revealed</span></div><div><strong>BOT 2</strong><span>10 revealed</span></div></div><div className="movement-list">{companies.map((company) => <div className="movement" key={company.id}><span className="mini-logo" style={{ backgroundColor: company.color }}>{company.name.slice(0, 1)}</span><strong>{company.name}</strong><span>{rupees(company.previous)}</span><b className={(movementTotals[company.id] || 0) >= 0 ? 'positive' : 'negative'}>{(movementTotals[company.id] || 0) >= 0 ? '+' : ''}{rupees(movementTotals[company.id] || 0)}</b><span>→</span><strong>{rupees(Math.max(0, company.previous + (movementTotals[company.id] || 0)))}</strong></div>)}</div><button className="next-round" onClick={continueRound}>{round === 10 ? 'See final results' : `Continue to round ${round + 1}`} <Icon>→</Icon></button></div></div>}
    {finalResults && <div className="overlay" role="dialog" aria-modal="true"><div className="resolution-modal final-modal"><div className="resolution-kicker"><span className="pulse"></span> GAME COMPLETE</div><h2>Final results</h2><p>Ten rounds resolved. Your final net worth is {money(netWorth)}.</p>{standings.map((entry, index) => <div className="final-standing" key={entry.id}><span>0{index + 1}</span><Avatar player={entry} /><strong>{entry.name}</strong><b>{money(entry.netWorth)}</b></div>)}<div className="winner-banner">Winner: <strong>{standings[0].name}</strong></div></div></div>}
  </main>
}

export default App
