import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './pages/home/App'
import './pages/home/style.css'
import { installDashboardNavigation } from './pages/navigation'

installDashboardNavigation()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
