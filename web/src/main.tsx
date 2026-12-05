import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SignedOut } from './lib/api';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { SplitPage } from './pages/Split';
import { FillPage } from './pages/Fill';
import { ManageJarsPage } from './pages/ManageJars';
import { EditJarPage } from './pages/EditJar';
import { SuggestionsPage } from './pages/Suggestions';
import { SignIn } from './pages/SignIn';
import { JarsPage } from './pages/Jars';
import { ActivityPage } from './pages/Activity';
import { AddPage } from './pages/Add';
import { ReceiptsPage } from './pages/Receipts';
import { AccountsPage } from './pages/Accounts';
// Fonts are bundled with the app, so no requests go to Google.
import '@fontsource/dm-sans/400.css';
import '@fontsource/dm-sans/500.css';
import '@fontsource/dm-sans/600.css';
import '@fontsource/dm-sans/700.css';
import '@fontsource/dm-serif-display/400.css';
import '@fontsource/dm-serif-display/400-italic.css';
import '@fontsource-variable/bricolage-grotesque/index.css';
import './styles.css';

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err) => {
      if (err instanceof SignedOut && location.pathname !== '/signin') location.assign('/signin');
    },
  }),
  defaultOptions: {
    queries: { retry: (count, err) => !(err instanceof SignedOut) && count < 2, staleTime: 15_000 },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/signin" element={<SignIn />} />
          <Route element={<Layout />}>
            <Route path="/" element={<JarsPage />} />
            <Route path="/activity" element={<ActivityPage />} />
            <Route path="/add" element={<AddPage />} />
            <Route path="/receipts" element={<ReceiptsPage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/split/:id" element={<SplitPage />} />
            <Route path="/fill" element={<FillPage />} />
            <Route path="/manage" element={<ManageJarsPage />} />
            <Route path="/manage/jar/:id" element={<EditJarPage />} />
            <Route path="/suggestions" element={<SuggestionsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
