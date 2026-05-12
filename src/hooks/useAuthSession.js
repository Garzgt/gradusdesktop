import { useContext } from 'react'
import AuthContext from '@/context/AuthContext'

export function useAuthSession() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuthSession must be used inside <AuthProvider>')
  return ctx
}
