import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

// Twitch 風ダークテーマにコミットする。index.html に付けているが、
// 念のためここでも確実に付与しておく（dark: バリアントは .dark 基準）。
document.documentElement.classList.add('dark')

const rootEl = document.getElementById('root')
if (!rootEl) throw new Error('#root が見つかりません')

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
