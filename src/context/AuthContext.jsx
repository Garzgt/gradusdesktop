import React, { createContext, useCallback, useEffect, useReducer } from 'react'
import {
  signIn as svcSignIn,
  signOut as svcSignOut,
  getProfile,
  onAuthStateChange,
} from '@/AuthSession/services/authSessionService'

const AuthContext = createContext(null)

const initialState = {
  session: null,
  profile: null,
  loading: true,
  error: null,
}

function reducer(state, action) {
  switch (action.type) {
    case 'LOADING':         return { ...state, loading: true, error: null }
    case 'AUTHENTICATED':   return { session: action.session, profile: action.profile, loading: false, error: null }
    case 'UNAUTHENTICATED': return { session: null, profile: null, loading: false, error: null }
    case 'ERROR':           return { ...state, loading: false, error: action.error }
    default:                return state
  }
}

export function AuthProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState)

  useEffect(() => {
    const { data: { subscription } } = onAuthStateChange(async (_event, session) => {
      if (session) {
        try {
          const profile = await getProfile(session.user.id)
          dispatch({ type: 'AUTHENTICATED', session, profile })
        } catch {
          dispatch({ type: 'ERROR', error: 'Failed to load teacher profile.' })
        }
      } else {
        dispatch({ type: 'UNAUTHENTICATED' })
      }
    })
    return () => subscription.unsubscribe()
  }, [])

  const signIn = useCallback(async (email, password) => {
    dispatch({ type: 'LOADING' })
    try {
      await svcSignIn(email, password)
      // onAuthStateChange fires and handles the AUTHENTICATED dispatch
    } catch (err) {
      dispatch({ type: 'ERROR', error: err.message ?? 'Login failed.' })
      throw err
    }
  }, [])

  const signOut = useCallback(async () => {
    await svcSignOut()
    // onAuthStateChange fires and handles the UNAUTHENTICATED dispatch
  }, [])

  return (
    <AuthContext.Provider value={{ ...state, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export default AuthContext
