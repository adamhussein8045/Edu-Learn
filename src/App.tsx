import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { Navbar } from './components/common/Navbar';
import { Footer } from './components/common/Footer';
import { ModernCursor } from './components/common/ModernCursor';
import { AiComingSoonModal, ErrorBoundary, ToastContainer } from './components/common/States';
import { HomePage } from './pages/public/HomePage';
import { CoursesPage } from './pages/public/CoursesPage';
import { CourseDetailPage } from './pages/public/CourseDetailPage';
import { CustomCmsPage } from './pages/public/CustomCmsPage';
import {
  AboutPage,
  ContactPage,
  FaqPage,
  PrivacyPolicyPage,
  TeachersPage,
  TermsPage,
} from './pages/public/PublicInfoPages';
import { LoginPage, RegisterPage, ResetPasswordPage } from './pages/public/AuthPages';
import { DashboardLayout, ProtectedRoute } from './pages/dashboard/DashboardLayout';
import {
  ParentDashboard,
  StudentDashboard,
  TeacherDashboard,
  TeachingAssistantDashboard,
} from './pages/dashboard/RoleDashboards';
import { PrivacySettingsPage, ProfileSettingsPage } from './pages/dashboard/ProfileAndPrivacyPages';
import { AdminDashboardPage, SuperAdminDashboardPage } from './pages/dashboard/AdminPages';
import { FriendsPage, MessagesPage } from './pages/tools/CommunityPages';
import {
  CareerRoadmapPage,
  FlashcardsPage,
  ProjectsPage,
  SmartProgressPage,
} from './pages/tools/LearningToolsPages';
import { LiveClassroomPage, WhiteboardPage } from './pages/tools/LiveAndWhiteboardPages';

function PublicShell({ children }: { children: React.ReactNode }) {
  const { siteSettings, user, lang } = useApp();
  const isMaintenance = Boolean(siteSettings.maintenance_mode);

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F8FF] dark:bg-[#080F20]">
      <Navbar />
      {isMaintenance && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2.5 text-center text-xs font-semibold text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {user?.role === 'super_admin'
              ? lang === 'ar'
                ? 'وضع الصيانة مفعّل حالياً للزوار (تظهر المنصة لك بصلاحية المدير العام).'
                : 'Maintenance mode is currently active for visitors (visible to you as Super Admin).'
              : lang === 'ar'
              ? 'المنصة حالياً في وضع الصيانة المجدولة لتحسين الخدمة. نعود قريباً.'
              : 'The platform is currently undergoing scheduled maintenance. Some actions may be limited.'}
          </span>
        </div>
      )}
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}

function WorkspaceShell({
  children,
  allowedRoles,
}: {
  children: React.ReactNode;
  allowedRoles?: string[];
}) {
  return (
    <div className="min-h-screen flex flex-col bg-[#F5F8FF] dark:bg-[#080F20]">
      <Navbar />
      <ProtectedRoute allowedRoles={allowedRoles}>
        <DashboardLayout>{children}</DashboardLayout>
      </ProtectedRoute>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <BrowserRouter>
          <ModernCursor />
          <Routes>
            {/* Public Routes */}
            <Route path="/" element={<PublicShell><HomePage /></PublicShell>} />
            <Route path="/courses" element={<PublicShell><CoursesPage /></PublicShell>} />
            <Route path="/courses/:id" element={<PublicShell><CourseDetailPage /></PublicShell>} />
            <Route path="/p/:slug" element={<PublicShell><CustomCmsPage /></PublicShell>} />
            <Route path="/teachers" element={<PublicShell><TeachersPage /></PublicShell>} />
            <Route path="/about" element={<PublicShell><AboutPage /></PublicShell>} />
            <Route path="/contact" element={<PublicShell><ContactPage /></PublicShell>} />
            <Route path="/faq" element={<PublicShell><FaqPage /></PublicShell>} />
            <Route path="/terms" element={<PublicShell><TermsPage /></PublicShell>} />
            <Route path="/privacy" element={<PublicShell><PrivacyPolicyPage /></PublicShell>} />
            <Route path="/login" element={<PublicShell><LoginPage /></PublicShell>} />
            <Route path="/register" element={<PublicShell><RegisterPage /></PublicShell>} />
            <Route path="/reset-password" element={<PublicShell><ResetPasswordPage /></PublicShell>} />
            <Route path="/projects" element={<PublicShell><ProjectsPage /></PublicShell>} />
            <Route path="/roadmap" element={<PublicShell><CareerRoadmapPage /></PublicShell>} />

            {/* Publicly testable Whiteboard (also persists when logged in) */}
            <Route
              path="/whiteboard"
              element={
                <PublicShell>
                  <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
                    <WhiteboardPage />
                  </div>
                </PublicShell>
              }
            />

            {/* Role Dashboards */}
            <Route
              path="/dashboard/student"
              element={
                <WorkspaceShell allowedRoles={['student', 'admin', 'super_admin']}>
                  <StudentDashboard />
                </WorkspaceShell>
              }
            />
            <Route
              path="/dashboard/teacher"
              element={
                <WorkspaceShell allowedRoles={['teacher', 'admin', 'super_admin']}>
                  <TeacherDashboard />
                </WorkspaceShell>
              }
            />
            <Route
              path="/dashboard/parent"
              element={
                <WorkspaceShell allowedRoles={['parent', 'admin', 'super_admin']}>
                  <ParentDashboard />
                </WorkspaceShell>
              }
            />
            <Route
              path="/dashboard/teaching_assistant"
              element={
                <WorkspaceShell allowedRoles={['teaching_assistant', 'admin', 'super_admin']}>
                  <TeachingAssistantDashboard />
                </WorkspaceShell>
              }
            />

            {/* Protected Learning & Community Tools */}
            <Route path="/flashcards" element={<WorkspaceShell><FlashcardsPage /></WorkspaceShell>} />
            <Route path="/progress" element={<WorkspaceShell><SmartProgressPage /></WorkspaceShell>} />
            <Route path="/friends" element={<WorkspaceShell><FriendsPage /></WorkspaceShell>} />
            <Route path="/messages" element={<WorkspaceShell><MessagesPage /></WorkspaceShell>} />
            <Route path="/live" element={<WorkspaceShell><LiveClassroomPage /></WorkspaceShell>} />
            <Route path="/live/:roomId" element={<WorkspaceShell><LiveClassroomPage /></WorkspaceShell>} />
            <Route path="/settings/profile" element={<WorkspaceShell><ProfileSettingsPage /></WorkspaceShell>} />
            <Route path="/settings/privacy" element={<WorkspaceShell><PrivacySettingsPage /></WorkspaceShell>} />

            {/* Admin & Super Admin */}
            <Route
              path="/admin"
              element={
                <WorkspaceShell allowedRoles={['admin', 'super_admin']}>
                  <AdminDashboardPage />
                </WorkspaceShell>
              }
            />
            <Route
              path="/super-admin"
              element={
                <WorkspaceShell allowedRoles={['super_admin']}>
                  <SuperAdminDashboardPage />
                </WorkspaceShell>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <ToastContainer />
          <AiComingSoonModal />
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}

