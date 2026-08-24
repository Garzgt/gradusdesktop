import React, { createContext, useCallback, useEffect, useReducer, useRef } from 'react'
import {
  signIn as svcSignIn,
  signOut as svcSignOut,
  getProfile,
  onAuthStateChange,
} from '@/AuthSession/services/authSessionService'
import { getIsOnline } from '@/services/networkStatus'
import { setCurrentUserId } from '@/services/currentUser'

const AuthContext = createContext(null)

const initialState = {
  session: null,
  profile: null,
  loading: false,
  error: null,
  initializing: true,
}

function reducer(state, action) {
  switch (action.type) {
    case 'LOADING':         return { ...state, loading: true, error: null }
    case 'AUTHENTICATED':   return { session: action.session, profile: action.profile, loading: false, error: null, initializing: false }
    case 'UNAUTHENTICATED': return { session: null, profile: null, loading: false, error: null, initializing: false }
    case 'ERROR':           return { session: null, profile: null, loading: false, error: action.error, initializing: false }
    default:                return state
  }
}

const PROFILE_CACHE_KEY = 'gradus_profile_cache'

function readProfileCache() {
  try { return JSON.parse(localStorage.getItem(PROFILE_CACHE_KEY)) } catch { return null }
}

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const blockAutoLogin    = useRef(localStorage.getItem('gradus_remember_me') !== 'true')

  useEffect(() => {
    const { data: { subscription } } = onAuthStateChange(async (_event, session) => {
      if (session) {
        if (blockAutoLogin.current) {
          dispatch({ type: 'UNAUTHENTICATED' })
          return
        }

        setCurrentUserId(session.user.id)

        const cached = readProfileCache()
        if (cached) {
          // Show app instantly from cache
          dispatch({ type: 'AUTHENTICATED', session, profile: cached })
          // Refresh profile in background only when online — avoids ERR_INTERNET_DISCONNECTED spam
          if (getIsOnline()) {
            getProfile(session.user.id, session.user.email)
              .then(fresh => {
                localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(fresh))
                dispatch({ type: 'AUTHENTICATED', session, profile: fresh })
              })
              .catch(() => {})
          }
          return
        }

        // First login — no cache yet, must fetch profile
        try {
          const timeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Could not load profile. Please sign in.')), 8000)
          )
          const profile = await Promise.race([
            getProfile(session.user.id, session.user.email),
            timeout,
          ])
          localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile))
          dispatch({ type: 'AUTHENTICATED', session, profile })
        } catch (err) {
          console.error('[AuthContext] getProfile failed:', err.message)
          blockAutoLogin.current = true
          dispatch({ type: 'UNAUTHENTICATED' })
        }
      } else {
        setCurrentUserId(null)
        dispatch({ type: 'UNAUTHENTICATED' })
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  const signIn = useCallback(async (email, password, rememberMe = false) => {
    if (rememberMe) {
      localStorage.setItem('gradus_remember_me', 'true')
    } else {
      localStorage.removeItem('gradus_remember_me')
    }
    blockAutoLogin.current = false
    dispatch({ type: 'LOADING' })
    try {
      await svcSignIn(email, password)
    } catch (err) {
      dispatch({ type: 'ERROR', error: err.message ?? 'Login failed.' })
      throw err
    }
  }, [])

  const signOut = useCallback(async () => {
    localStorage.removeItem(PROFILE_CACHE_KEY)
    setCurrentUserId(null)
    await svcSignOut()
  }, [])

  return (
    <AuthContext.Provider value={{ ...state, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export default AuthContext
