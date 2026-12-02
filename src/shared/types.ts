export type UserRole =
  | 'student'
  | 'teacher'
  | 'parent'
  | 'teaching_assistant'
  | 'admin'
  | 'super_admin';

export type AccountTypeLabel =
  | 'child'
  | 'student'
  | 'teacher'
  | 'engineer'
  | 'other_professional';

export type AccountStatus = 'active' | 'inactive' | 'suspended';

export type Language = 'ar' | 'en';
export type ThemeMode = 'light' | 'dark';

export type PrivacyScope = 'everyone' | 'friends' | 'only_me';
export type PresenceScope = 'everyone' | 'friends' | 'nobody';
export type AccountTypeScope = 'everyone' | 'friends';
export type Discoverability = 'discoverable' | 'hidden';
export type FriendRequestScope = 'everyone' | 'friends_of_friends' | 'nobody';

export interface PrivacySettings {
  userId: string;
  profilePhotoVisibility: PrivacyScope;
  biographyVisibility: PrivacyScope;
  friendsListVisibility: PrivacyScope;
  accountTypeVisibility: AccountTypeScope;
  onlineStatusVisibility: PresenceScope;
  lastSeenVisibility: PresenceScope;
  discoverability: Discoverability;
  friendRequestPolicy: FriendRequestScope;
}

export interface PublicProfileView {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  bio: string | null;
  accountTypeLabel: AccountTypeLabel | null;
  role: UserRole;
  isOnline: boolean | null;
  lastSeenAt: string | null;
  friendsCount: number | null;
  joinedAt: string;
  canSendFriendRequest: boolean;
  isBlocked: boolean;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  accountTypeLabel: AccountTypeLabel;
  avatarUrl: string | null;
  bio: string;
  teacherStatus: 'none' | 'pending' | 'approved' | 'rejected';
  accountStatus?: AccountStatus;
  xpTotal: number;
  isOnline: boolean;
  lastSeenAt: string;
  lastSignInAt?: string | null;
  createdAt: string;
}

export type CourseStatus = 'draft' | 'pending_review' | 'approved' | 'rejected';
export type CourseDifficulty = 'beginner' | 'intermediate' | 'advanced';

export interface Category {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  iconName?: string;
  sortOrder?: number;
  isActive?: boolean;
}

export interface Course {
  id: string;
  teacherId: string;
  teacherName?: string;
  categoryId: string;
  categoryNameAr?: string;
  categoryNameEn?: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  thumbnailUrl: string | null;
  difficulty: CourseDifficulty;
  language: 'ar' | 'en' | 'bilingual';
  priceEgp: number;
  status: CourseStatus;
  isPublished?: boolean;
  rejectionReason?: string | null;
  isDevSample: boolean;
  viewsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Lesson {
  id: string;
  sectionId: string;
  courseId: string;
  titleAr: string;
  titleEn: string;
  contentAr: string;
  contentEn: string;
  videoProvider: 'local_placeholder' | 'external_abstraction';
  videoUrl?: string;
  videoDurationMinutes: number;
  attachmentUrl: string | null;
  resourceUrl?: string;
  isFreePreview: boolean;
  sortOrder: number;
}

export interface CourseSection {
  id: string;
  courseId: string;
  titleAr: string;
  titleEn: string;
  sortOrder: number;
  lessons: Lesson[];
}

export interface TapermissionSet {
  manageLessons: boolean;
  gradeAssignments: boolean;
  moderateComments: boolean;
  manageLiveAttendance: boolean;
}

export interface SiteSettings {
  id: string;
  site_name: string;
  site_description_ar: string;
  site_description_en: string;
  slogan_ar: string;
  slogan_en: string;
  logo_url: string;
  logo_width: number;
  logo_height: number;
  favicon_url: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  navy_color: string;
  default_theme: 'light' | 'dark';
  font_ar: string;
  font_en: string;
  footer_text_ar: string;
  footer_text_en: string;
  copyright_ar: string;
  copyright_en: string;
  registration_enabled: boolean | number;
  maintenance_mode: boolean | number;
  updated_at: string;
}

export interface SitePage {
  id: string;
  slug: string;
  title_ar: string;
  title_en: string;
  description_ar: string;
  description_en: string;
  is_system: boolean | number;
  is_visible: boolean | number;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SiteSection {
  id: string;
  page_slug: string;
  section_key: string;
  section_type: string;
  title_ar: string;
  title_en: string;
  subtitle_ar: string;
  subtitle_en: string;
  body_ar: string;
  body_en: string;
  cta_label_ar: string;
  cta_label_en: string;
  cta_href: string;
  background_style: string;
  layout_variant: string;
  image_url: string | null;
  sort_order: number;
  is_visible: boolean | number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SiteContentItem {
  id: string;
  content_key: string;
  group_name: string;
  element_type: string;
  value_ar: string;
  value_en: string;
  deleted_at: string | null;
  updated_at: string;
}

export interface NavigationItem {
  id: string;
  location: 'header' | 'footer_platform' | 'footer_support';
  label_ar: string;
  label_en: string;
  href: string;
  icon_name: string;
  sort_order: number;
  is_visible: boolean | number;
  open_in_new_tab: boolean | number;
  deleted_at: string | null;
}

export interface AnnouncementBanner {
  id: string;
  title_ar: string;
  title_en: string;
  body_ar: string;
  body_en: string;
  link_url: string;
  link_label_ar: string;
  link_label_en: string;
  variant: 'info' | 'brand' | 'warning';
  is_active: boolean | number;
  deleted_at: string | null;
}

export interface MediaAsset {
  id: string;
  file_name: string;
  file_url: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
  folder: string;
  alt_ar: string;
  alt_en: string;
  deleted_at: string | null;
  created_at: string;
}
