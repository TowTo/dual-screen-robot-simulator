import { Navigate, Route, Routes } from 'react-router-dom'

import { SimulatorPage } from './pages/SimulatorPage'

/**
 * App UI 路由表。仿真页是沉浸式页面：自己铺满可视区，不套 AppShell。
 */
export function App() {
  return (
    <Routes>
      <Route index element={<SimulatorPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
