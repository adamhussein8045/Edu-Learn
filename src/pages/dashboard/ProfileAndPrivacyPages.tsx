import React, { useEffect, useState } from 'react';
import { Eye, Upload } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { apiFetch } from '../../lib/api';
import type { PrivacySettings, PublicProfileView } from '../../shared/types';
import { LoadingSkeleton } from '../../components/common/States';

export function ProfileSettingsPage() {
  const { user, lang, t, notify, refreshUser } = useApp();
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [accountTypeLabel, setAccountTypeLabel] = useState(user?.accountTypeLabel || 'student');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) {
      setFullName(user.fullName);
      setBio(user.bio);
      setAccountTypeLabel(user.accountTypeLabel);
    }
  }, [user]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, bio, accountTypeLabel }),
      });
      await refreshUser();
      notify(lang === 'ar' ? 'تم تحديث الملف الشخصي' : 'Profile updated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('avatar', file);
    try {
      await apiFetch('/api/profile/avatar', { method: 'POST', body: fd });
      await refreshUser();
      notify(lang === 'ar' ? 'تم رفع الصورة الشخصية' : 'Profile picture uploaded', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed', 'error');
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.profile}</h1>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex items-center gap-5">
        <div className="w-16 h-16 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex items-center justify-center shrink-0">
          {user?.avatarUrl ? (
            <img src={user.avatarUrl} alt={user.fullName} className="w-full h-full object-cover" />
          ) : (
            <span className="text-lg font-bold text-[#071A3D] dark:text-white">
              {user?.fullName.slice(0, 2).toUpperCase()}
            </span>
          )}
        </div>
        <div className="space-y-1.5">
          <p className="text-sm font-semibold text-[#071A3D] dark:text-white">{user?.email}</p>
          <p className="text-xs text-slate-500">
            {lang === 'ar' ? 'تاريخ الانضمام:' : 'Joined:'}{' '}
            {user?.createdAt ? new Date(user.createdAt).toLocaleDateString() : ''}
          </p>
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
            <Upload className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'رفع صورة شخصية' : 'Upload Photo'}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={handleAvatarUpload} />
          </label>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
      >
        <div>
          <label htmlFor="prof-name" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
          </label>
          <input
            id="prof-name"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <label htmlFor="prof-type" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'نوع الحساب' : 'Account Classification'}
          </label>
          <select
            id="prof-type"
            value={accountTypeLabel}
            onChange={(e) => setAccountTypeLabel(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          >
            <option value="child">{t.accountTypes.child}</option>
            <option value="student">{t.accountTypes.student}</option>
            <option value="teacher">{t.accountTypes.teacher}</option>
            <option value="engineer">{t.accountTypes.engineer}</option>
            <option value="other_professional">{t.accountTypes.other_professional}</option>
          </select>
        </div>

        <div>
          <label htmlFor="prof-bio" className="block text-sm font-medium mb-1">
            {lang === 'ar' ? 'النبذة التعريفية' : 'Biography'}
          </label>
          <textarea
            id="prof-bio"
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold"
        >
          {saving ? t.common.loading : t.common.save}
        </button>
      </form>
    </div>
  );
}

export function PrivacySettingsPage() {
  const { user, lang, t, notify } = useApp();
  const [settings, setSettings] = useState<PrivacySettings | null>(null);
  const [previewMode, setPreviewMode] = useState<'stranger' | 'friend'>('stranger');
  const [previewProfile, setPreviewProfile] = useState<PublicProfileView | null>(null);

  const loadPreview = (mode: 'stranger' | 'friend') => {
    if (!user) return;
    apiFetch<{ profile: PublicProfileView }>(`/api/users/${user.id}/public?previewAs=${mode}`)
      .then((res) => setPreviewProfile(res.profile))
      .catch(() => {});
  };

  useEffect(() => {
    apiFetch<{ settings: PrivacySettings }>('/api/profile/privacy')
      .then((res) => setSettings(res.settings))
      .catch(() => {});
    loadPreview(previewMode);
  }, [user?.id]);

  useEffect(() => {
    loadPreview(previewMode);
  }, [previewMode]);

  if (!settings) return <LoadingSkeleton rows={5} />;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/profile/privacy', {
        method: 'PUT',
        body: JSON.stringify({
          profilePhotoVisibility: settings.profilePhotoVisibility,
          biographyVisibility: settings.biographyVisibility,
          friendsListVisibility: settings.friendsListVisibility,
          accountTypeVisibility: settings.accountTypeVisibility,
          onlineStatusVisibility: settings.onlineStatusVisibility,
          lastSeenVisibility: settings.lastSeenVisibility,
          discoverability: settings.discoverability,
          friendRequestPolicy: settings.friendRequestPolicy,
        }),
      });
      notify(lang === 'ar' ? 'تم حفظ إعدادات الخصوصية' : 'Privacy settings saved', 'success');
      loadPreview(previewMode);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  };

  const scopeLabels = {
    everyone: lang === 'ar' ? 'الجميع' : 'Everyone',
    friends: lang === 'ar' ? 'الأصدقاء فقط' : 'Friends only',
    only_me: lang === 'ar' ? 'أنا فقط' : 'Only me',
    nobody: lang === 'ar' ? 'لا أحد' : 'Nobody',
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-[#071A3D] dark:text-white">{t.sidebar.privacy}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {lang === 'ar'
            ? 'تُطبق هذه الإعدادات مباشرة في استعلامات الخادم لحماية خصوصية حسابك.'
            : 'These rules are enforced directly in backend queries to protect your account visibility.'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="priv-photo" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'ظهور الصورة الشخصية' : 'Profile Photo Visibility'}
              </label>
              <select
                id="priv-photo"
                value={settings.profilePhotoVisibility}
                onChange={(e) => setSettings({ ...settings, profilePhotoVisibility: e.target.value as PrivacySettings['profilePhotoVisibility'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends">{scopeLabels.friends}</option>
                <option value="only_me">{scopeLabels.only_me}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-bio" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'ظهور النبذة التعريفية' : 'Biography Visibility'}
              </label>
              <select
                id="priv-bio"
                value={settings.biographyVisibility}
                onChange={(e) => setSettings({ ...settings, biographyVisibility: e.target.value as PrivacySettings['biographyVisibility'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends">{scopeLabels.friends}</option>
                <option value="only_me">{scopeLabels.only_me}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-friends" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'ظهور قائمة الأصدقاء' : 'Friends List Visibility'}
              </label>
              <select
                id="priv-friends"
                value={settings.friendsListVisibility}
                onChange={(e) => setSettings({ ...settings, friendsListVisibility: e.target.value as PrivacySettings['friendsListVisibility'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends">{scopeLabels.friends}</option>
                <option value="only_me">{scopeLabels.only_me}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-type" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'ظهور نوع الحساب' : 'Account Type Visibility'}
              </label>
              <select
                id="priv-type"
                value={settings.accountTypeVisibility}
                onChange={(e) => setSettings({ ...settings, accountTypeVisibility: e.target.value as PrivacySettings['accountTypeVisibility'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends">{scopeLabels.friends}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-online" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'حالة الاتصال (متصل الآن)' : 'Online Status'}
              </label>
              <select
                id="priv-online"
                value={settings.onlineStatusVisibility}
                onChange={(e) => setSettings({ ...settings, onlineStatusVisibility: e.target.value as PrivacySettings['onlineStatusVisibility'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends">{scopeLabels.friends}</option>
                <option value="nobody">{scopeLabels.nobody}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-lastseen" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'آخر ظهور' : 'Last Seen'}
              </label>
              <select
                id="priv-lastseen"
                value={settings.lastSeenVisibility}
                onChange={(e) => setSettings({ ...settings, lastSeenVisibility: e.target.value as PrivacySettings['lastSeenVisibility'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends">{scopeLabels.friends}</option>
                <option value="nobody">{scopeLabels.nobody}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-disc" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'قابلية اكتشاف الحساب' : 'Profile Discoverability'}
              </label>
              <select
                id="priv-disc"
                value={settings.discoverability}
                onChange={(e) => setSettings({ ...settings, discoverability: e.target.value as PrivacySettings['discoverability'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="discoverable">{lang === 'ar' ? 'قابل للاكتشاف' : 'Discoverable'}</option>
                <option value="hidden">{lang === 'ar' ? 'مخفي' : 'Hidden'}</option>
              </select>
            </div>

            <div>
              <label htmlFor="priv-req" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'طلبات الصداقة' : 'Friend Requests'}
              </label>
              <select
                id="priv-req"
                value={settings.friendRequestPolicy}
                onChange={(e) => setSettings({ ...settings, friendRequestPolicy: e.target.value as PrivacySettings['friendRequestPolicy'] })}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F5F8FF] dark:bg-slate-800 text-sm"
              >
                <option value="everyone">{scopeLabels.everyone}</option>
                <option value="friends_of_friends">{lang === 'ar' ? 'أصدقاء الأصدقاء' : 'Friends of friends'}</option>
                <option value="nobody">{scopeLabels.nobody}</option>
              </select>
            </div>
          </div>

          <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#1769FF] text-white text-sm font-semibold">
            {t.common.save}
          </button>
        </form>

        {/* Live Profile Preview */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-[#071A3D] dark:text-white text-sm">
              <Eye className="w-4 h-4 text-[#1769FF]" />
              <span>{lang === 'ar' ? 'معاينة كيف يراك الآخرون' : 'Profile Visibility Preview'}</span>
            </div>
            <div className="flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setPreviewMode('stranger')}
                className={`px-2.5 py-1 text-xs rounded-md font-medium ${
                  previewMode === 'stranger' ? 'bg-white dark:bg-slate-700 shadow-xs' : 'text-slate-500'
                }`}
              >
                {lang === 'ar' ? 'مستخدم عام' : 'Public'}
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('friend')}
                className={`px-2.5 py-1 text-xs rounded-md font-medium ${
                  previewMode === 'friend' ? 'bg-white dark:bg-slate-700 shadow-xs' : 'text-slate-500'
                }`}
              >
                {lang === 'ar' ? 'صديق' : 'Friend'}
              </button>
            </div>
          </div>

          {previewProfile && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-800 pt-4 text-sm">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex items-center justify-center">
                  {previewProfile.avatarUrl ? (
                    <img src={previewProfile.avatarUrl} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-xs text-slate-400">{lang === 'ar' ? 'مخفي' : 'Hidden'}</span>
                  )}
                </div>
                <div>
                  <p className="font-bold text-[#071A3D] dark:text-white">{previewProfile.fullName}</p>
                  <p className="text-xs text-slate-500">
                    {previewProfile.accountTypeLabel
                      ? t.accountTypes[previewProfile.accountTypeLabel]
                      : lang === 'ar'
                      ? 'نوع الحساب مخفي'
                      : 'Account type hidden'}
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <strong>{lang === 'ar' ? 'النبذة:' : 'Bio:'}</strong>{' '}
                {previewProfile.bio !== null ? (previewProfile.bio || '—') : lang === 'ar' ? 'مخفية' : 'Hidden'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <strong>{lang === 'ar' ? 'عدد الأصدقاء:' : 'Friends count:'}</strong>{' '}
                {previewProfile.friendsCount !== null ? previewProfile.friendsCount : lang === 'ar' ? 'مخفي' : 'Hidden'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <strong>{lang === 'ar' ? 'حالة الاتصال:' : 'Online status:'}</strong>{' '}
                {previewProfile.isOnline === null
                  ? lang === 'ar'
                    ? 'مخفية'
                    : 'Hidden'
                  : previewProfile.isOnline
                  ? lang === 'ar'
                    ? 'متصل'
                    : 'Online'
                  : lang === 'ar'
                  ? 'غير متصل'
                  : 'Offline'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
