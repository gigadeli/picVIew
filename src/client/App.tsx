import { Route, Routes } from 'react-router'
import Layout from './components/Layout'
import Feed from './routes/Feed'
import NewPost from './routes/NewPost'
import PostDetail from './routes/PostDetail'
import NotFound from './routes/NotFound'
import Admin from './routes/Admin'

export default function App() {
  return (
    <Routes>
      {/* 管理画面は通常のヘッダ/ナビを持たない独立ページ（Layout の外） */}
      <Route path="/admin" element={<Admin />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Feed />} />
        <Route path="/new" element={<NewPost />} />
        <Route path="/post/:id" element={<PostDetail />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
