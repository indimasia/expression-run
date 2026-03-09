import { useState, useEffect, useRef, useCallback } from 'react'
import * as faceapi from 'face-api.js'
import './App.css'

const PLAYER_COLORS = ['#ff6b6b', '#48dbfb']
const PLAYER_EMOJIS = ['🏃‍♂️', '🏃‍♀️']
const TRACK_LENGTH = 100
const EXPRESSION_THRESHOLD = 0.3

const EXPRESSION_EMOJIS = {
  happy: '😄',
  sad: '😢',
  angry: '😠',
  surprised: '😲',
  fearful: '😨',
  disgusted: '🤢',
  neutral: '😐',
}

function getExpressionIntensity(expressions) {
  if (!expressions) return 0
  const { neutral, ...rest } = expressions
  return Math.max(...Object.values(rest))
}

function getDominantExpression(expressions) {
  if (!expressions) return 'neutral'
  let max = 0, dominant = 'neutral'
  for (const [expr, val] of Object.entries(expressions)) {
    if (val > max) { max = val; dominant = expr }
  }
  return dominant
}

function Confetti() {
  const colors = ['#ff6b6b', '#feca57', '#48dbfb', '#ff9ff3', '#55efc4', '#a29bfe']
  const confettis = Array.from({ length: 60 }, (_, i) => ({
    id: i,
    left: Math.random() * 100,
    color: colors[Math.floor(Math.random() * colors.length)],
    delay: Math.random() * 3,
    duration: 2 + Math.random() * 3,
    size: 6 + Math.random() * 10,
    shape: Math.random() > 0.5 ? 'square' : 'circle',
  }))

  return (
    <div className="confetti-container">
      {confettis.map(c => (
        <div key={c.id} className="confetti" style={{
          left: `${c.left}%`, width: c.size, height: c.size,
          backgroundColor: c.color,
          borderRadius: c.shape === 'circle' ? '50%' : '2px',
          animationDuration: `${c.duration}s`, animationDelay: `${c.delay}s`,
        }} />
      ))}
    </div>
  )
}

function App() {
  const [gameState, setGameState] = useState('lobby')
  const [players, setPlayers] = useState([
    { name: 'Player 1', progress: 0, speed: 0, expression: 'neutral', expressionIntensity: 0 },
    { name: 'Player 2', progress: 0, speed: 0, expression: 'neutral', expressionIntensity: 0 },
  ])
  const [countdown, setCountdown] = useState(3)
  const [winner, setWinner] = useState(null)
  const [modelsLoaded, setModelsLoaded] = useState(false)

  const videoRef = useRef(null)
  const detectionRef = useRef(null)
  const gameLoopRef = useRef(null)
  const streamRef = useRef(null)
  const stateRef = useRef('lobby')
  const prevExpressionsRef = useRef(['neutral', 'neutral'])

  stateRef.current = gameState

  const loadModels = async () => {
    try {
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
        faceapi.nets.faceExpressionNet.loadFromUri('/models'),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri('/models'),
      ])
      setModelsLoaded(true)
      return true
    } catch (err) {
      console.error('Failed to load models:', err)
      return false
    }
  }

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: 'user' },
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await new Promise((resolve) => {
          videoRef.current.onloadedmetadata = () => {
            videoRef.current.play().then(resolve).catch(resolve)
          }
        })
      }
      return true
    } catch (err) {
      console.error('Camera access denied:', err)
      return false
    }
  }

  const startDetection = useCallback(() => {
    if (detectionRef.current) clearInterval(detectionRef.current)
    let detecting = false
    detectionRef.current = setInterval(async () => {
      if (detecting) return
      if (!videoRef.current || videoRef.current.readyState !== 4) return
      detecting = true
      try {
        const detections = await faceapi
          .detectAllFaces(videoRef.current, new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.3 }))
          .withFaceExpressions()
        if (detections.length > 0) {
          const vidW = videoRef.current.videoWidth
          const midX = vidW / 2
          const prevExpr = prevExpressionsRef.current
          setPlayers(prev => {
            const u = [...prev]
            // Reset both players first
            u[0] = { ...u[0], expressionIntensity: 0, speed: 0 }
            u[1] = { ...u[1], expressionIntensity: 0, speed: 0 }
            for (const det of detections) {
              const faceCenterX = det.detection.box.x + det.detection.box.width / 2
              // Video is mirrored (scaleX(-1)):
              // Raw x < midpoint = left side of camera = RIGHT side on screen = Player 2
              // Raw x > midpoint = right side of camera = LEFT side on screen = Player 1
              const playerIdx = faceCenterX < midX ? 1 : 0
              const intensity = getExpressionIntensity(det.expressions)
              const dominant = getDominantExpression(det.expressions)
              // Speed only when expression CHANGES (not from holding)
              const changed = dominant !== 'neutral' && dominant !== prevExpr[playerIdx]
              prevExpr[playerIdx] = dominant
              u[playerIdx] = { ...u[playerIdx], expressionIntensity: intensity, expression: dominant,
                speed: changed ? intensity * 2.5 : 0 }
            }
            return u
          })
        } else {
          setPlayers(prev => prev.map(p => ({ ...p, speed: 0, expressionIntensity: 0 })))
        }
      } catch {} finally {
        detecting = false
      }
    }, 150)
  }, [])

  const startGameLoop = useCallback(() => {
    if (gameLoopRef.current) cancelAnimationFrame(gameLoopRef.current)
    let last = performance.now()
    const loop = (t) => {
      const dt = (t - last) / 1000
      last = t
      setPlayers(prev => {
        const u = prev.map(p => ({ ...p, progress: Math.min(TRACK_LENGTH, p.progress + p.speed * dt * 8) }))
        const f = u.find(p => p.progress >= TRACK_LENGTH)
        if (f) { setWinner(f.name); setGameState('finished'); return u }
        return u
      })
      if (stateRef.current === 'playing') gameLoopRef.current = requestAnimationFrame(loop)
    }
    gameLoopRef.current = requestAnimationFrame(loop)
  }, [])

  const handleStart = async () => {
    setGameState('loading')
    if (!modelsLoaded) { const ok = await loadModels(); if (!ok) return }
    const cam = await startCamera()
    if (!cam) return

    setGameState('countdown')
    setCountdown(3)
    let c = 3
    const ci = setInterval(() => {
      c--
      if (c === 0) {
        setCountdown('GO!')
        setTimeout(() => { setGameState('playing'); clearInterval(ci) }, 800)
      } else setCountdown(c)
    }, 1000)
  }

  useEffect(() => {
    if (gameState === 'playing') { startDetection(); startGameLoop() }
    return () => {
      if (detectionRef.current) clearInterval(detectionRef.current)
      if (gameLoopRef.current) cancelAnimationFrame(gameLoopRef.current)
    }
  }, [gameState, startDetection, startGameLoop])

  useEffect(() => () => {
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop())
  }, [])

  const handleRestart = () => {
    setPlayers([
      { name: players[0].name, progress: 0, speed: 0, expression: 'neutral', expressionIntensity: 0 },
      { name: players[1].name, progress: 0, speed: 0, expression: 'neutral', expressionIntensity: 0 },
    ])
    setWinner(null); setGameState('lobby')
    prevExpressionsRef.current = ['neutral', 'neutral']
    if (detectionRef.current) clearInterval(detectionRef.current)
    if (gameLoopRef.current) cancelAnimationFrame(gameLoopRef.current)
  }

  const updateName = (i, name) => {
    setPlayers(prev => { const u = [...prev]; u[i] = { ...u[i], name }; return u })
  }

  const isGameScreen = gameState === 'playing' || gameState === 'countdown' || gameState === 'finished'

  return (
    <div className={isGameScreen ? 'game-fullscreen' : undefined}>
      {/* Persistent video element - always in DOM so camera stream survives state changes */}
      <video
        ref={videoRef}
        className={isGameScreen ? 'camera-bg' : undefined}
        style={!isGameScreen ? { position: 'fixed', width: 0, height: 0, opacity: 0, pointerEvents: 'none' } : undefined}
        autoPlay playsInline muted
      />

      {/* ===== LOBBY ===== */}
      {gameState === 'lobby' && (
        <div className="lobby">
          <h1>EXPRESSION RUN!</h1>
          <p className="subtitle">Make crazy faces to race! Both players face the camera together!</p>
          <div className="players-setup">
            {players.map((p, i) => (
              <div className="player-input" key={i}>
                <span className="avatar">{PLAYER_EMOJIS[i]}</span>
                <input value={p.name} onChange={e => updateName(i, e.target.value)} placeholder={`Player ${i + 1}`} />
              </div>
            ))}
          </div>
          <button className="btn-start" onClick={handleStart}>START RACE</button>
        </div>
      )}

      {/* ===== LOADING ===== */}
      {gameState === 'loading' && (
        <div className="loading-screen">
          <div className="loading-spinner" />
          <h2>LOADING FACE DETECTION...</h2>
          <p style={{ color: 'rgba(255,255,255,0.5)' }}>Getting the track ready</p>
        </div>
      )}

      {/* ===== GAME CONTENT ===== */}
      {isGameScreen && (
        <>

      {/* Split overlay - both players active simultaneously */}
      <div className="split-overlay">
        <div className="split-half left active-side">
          <div className="side-border" style={{ borderColor: PLAYER_COLORS[0] }} />
          <div className="side-hud" style={{ '--pc': PLAYER_COLORS[0] }}>
            <span className="hud-emoji">{PLAYER_EMOJIS[0]}</span>
            <span className="hud-name" style={{ color: PLAYER_COLORS[0] }}>{players[0].name}</span>
          </div>
          <div className="face-feedback">
            <div className={`feedback-emoji ${players[0].expressionIntensity > EXPRESSION_THRESHOLD ? 'show' : ''}`}>
              {EXPRESSION_EMOJIS[players[0].expression] || '😐'}
            </div>
          </div>
        </div>

        <div className="split-divider">
          <span className="vs-badge">VS</span>
        </div>

        <div className="split-half right active-side">
          <div className="side-border" style={{ borderColor: PLAYER_COLORS[1] }} />
          <div className="side-hud right-pos" style={{ '--pc': PLAYER_COLORS[1] }}>
            <span className="hud-emoji">{PLAYER_EMOJIS[1]}</span>
            <span className="hud-name" style={{ color: PLAYER_COLORS[1] }}>{players[1].name}</span>
          </div>
          <div className="face-feedback">
            <div className={`feedback-emoji ${players[1].expressionIntensity > EXPRESSION_THRESHOLD ? 'show' : ''}`}>
              {EXPRESSION_EMOJIS[players[1].expression] || '😐'}
            </div>
          </div>
        </div>
      </div>

      {/* Energy meters - one for each player */}
      {gameState === 'playing' && (
        <>
          <div className="energy-meter em-left">
            <div className="em-bar">
              <div className="em-fill" style={{
                height: `${players[0].expressionIntensity * 100}%`,
                background: players[0].expressionIntensity > 0.5 ? 'linear-gradient(0deg, #55efc4, #00b894)'
                  : players[0].expressionIntensity > EXPRESSION_THRESHOLD ? 'linear-gradient(0deg, #feca57, #f39c12)'
                  : 'linear-gradient(0deg, #636e72, #2d3436)',
              }} />
            </div>
            <span className="em-label">ENERGY</span>
          </div>
          <div className="energy-meter em-right">
            <div className="em-bar">
              <div className="em-fill" style={{
                height: `${players[1].expressionIntensity * 100}%`,
                background: players[1].expressionIntensity > 0.5 ? 'linear-gradient(0deg, #55efc4, #00b894)'
                  : players[1].expressionIntensity > EXPRESSION_THRESHOLD ? 'linear-gradient(0deg, #feca57, #f39c12)'
                  : 'linear-gradient(0deg, #636e72, #2d3436)',
              }} />
            </div>
            <span className="em-label">ENERGY</span>
          </div>
        </>
      )}

      {/* Transparent race overlay at bottom */}
      <div className="race-overlay">
        <div className="race-tracks">
          {players.map((p, i) => (
            <div className="race-lane" key={i}>
              <div className="lane-tag" style={{ color: PLAYER_COLORS[i] }}>
                {PLAYER_EMOJIS[i]} {p.name}
              </div>
              <div className="lane-bar">
                <div className="lane-bg" />
                <div className="lane-fill" style={{
                  width: `${p.progress}%`,
                  background: `linear-gradient(90deg, ${PLAYER_COLORS[i]}66, ${PLAYER_COLORS[i]})`,
                }} />
                <div className={`lane-runner ${p.speed > 0 ? 'bouncing' : ''}`}
                  style={{ left: `calc(${Math.min(p.progress, 95)}% - 15px)` }}>
                  {PLAYER_EMOJIS[i]}
                  {p.speed > 0.5 && (
                    <div className="trail">
                      <div className="trail-line" />
                      <div className="trail-line" />
                      <div className="trail-line" />
                    </div>
                  )}
                </div>
                <div className="lane-flag">🏁</div>
              </div>
              <div className="lane-pct">{Math.round(p.progress)}%</div>
            </div>
          ))}
        </div>
        <div className="crowd">
          {['👏','🎉','📣','👀','🔥','💪','👏','🎊','📢','🤩','🙌','⚡'].map((e, i) => (
            <span key={i} className="fan">{e}</span>
          ))}
        </div>
      </div>

      {/* Countdown */}
      {gameState === 'countdown' && (
        <div className="countdown-overlay">
          <div className="countdown-number" key={countdown}>{countdown}</div>
        </div>
      )}

      {/* Winner */}
      {gameState === 'finished' && (
        <>
          <Confetti />
          <div className="winner-overlay">
            <div className="trophy">🏆</div>
            <h2>WINNER!</h2>
            <div className="winner-name">{winner}</div>
            <button className="btn-restart" onClick={handleRestart}>RACE AGAIN</button>
          </div>
        </>
      )}
        </>
      )}
    </div>
  )
}

export default App
