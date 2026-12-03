import type { Language } from './types';

export type AppErrorCode =
  | 'AUTH_REQUIRED'
  | 'SESSION_EXPIRED'
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_NOT_VERIFIED'
  | 'EMAIL_ALREADY_EXISTS'
  | 'ACCOUNT_SUSPENDED'
  | 'ACCOUNT_INACTIVE'
  | 'REGISTRATION_DISABLED'
  | 'RESET_TOKEN_INVALID'
  | 'WEAK_PASSWORD'
  | 'BOOTSTRAP_LOCKED'
  | 'INVALID_BOOTSTRAP_PASSCODE'
  | 'PERMISSION_DENIED'
  | 'TEACHER_NOT_APPROVED'
  | 'ENROLLMENT_REQUIRED'
  | 'FRIENDSHIP_REQUIRED'
  | 'USER_BLOCKED'
  | 'CANNOT_MODIFY_SELF'
  | 'LAST_SUPER_ADMIN'
  | 'MODERATION_FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'INVALID_EMAIL'
  | 'INVALID_PASSWORD_LENGTH'
  | 'INVALID_FRIENDSHIP_CODE'
  | 'INVALID_SLUG'
  | 'EMPTY_MESSAGE'
  | 'INVALID_INPUT'
  | 'INVALID_JSON'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'NO_FILE_SELECTED'
  | 'UPLOAD_FAILED'
  | 'NOT_FOUND'
  | 'DUPLICATE_ENTRY'
  | 'CONFLICT'
  | 'DB_READ_FAILED'
  | 'DB_WRITE_FAILED'
  | 'DB_SCHEMA_NOT_READY'
  | 'NETWORK_ERROR'
  | 'OFFLINE_ERROR'
  | 'TIMEOUT_ERROR'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  | 'UNKNOWN_ERROR';

export interface UploadPolicy {
  id: 'avatar' | 'project_attachment' | 'admin_media' | 'admin_logo' | 'admin_favicon' | 'admin_thumbnail';
  maxBytes: number;
  maxSizeMb: number;
  acceptedMimeTypes: readonly string[];
  acceptedFormatsEn: string;
  acceptedFormatsAr: string;
  isImageOnly: boolean;
}

export const UPLOAD_POLICIES: Record<
  'AVATAR' | 'PROJECT_ATTACHMENT' | 'ADMIN_MEDIA' | 'ADMIN_LOGO' | 'ADMIN_FAVICON' | 'ADMIN_THUMBNAIL',
  UploadPolicy
> = {
  AVATAR: {
    id: 'avatar',
    maxBytes: 2 * 1024 * 1024,
    maxSizeMb: 2,
    acceptedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    acceptedFormatsEn: 'PNG, JPG, or WebP',
    acceptedFormatsAr: 'PNG أو JPG أو WebP',
    isImageOnly: true,
  },
  PROJECT_ATTACHMENT: {
    id: 'project_attachment',
    maxBytes: 5 * 1024 * 1024,
    maxSizeMb: 5,
    acceptedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
    acceptedFormatsEn: 'PNG, JPG, WebP, or PDF',
    acceptedFormatsAr: 'PNG أو JPG أو WebP أو PDF',
    isImageOnly: false,
  },
  ADMIN_MEDIA: {
    id: 'admin_media',
    maxBytes: 8 * 1024 * 1024,
    maxSizeMb: 8,
    acceptedMimeTypes: [
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/svg+xml',
      'image/x-icon',
      'image/vnd.microsoft.icon',
      'application/pdf',
    ],
    acceptedFormatsEn: 'PNG, JPG, WebP, SVG, ICO, or PDF',
    acceptedFormatsAr: 'PNG أو JPG أو WebP أو SVG أو ICO أو PDF',
    isImageOnly: false,
  },
  ADMIN_LOGO: {
    id: 'admin_logo',
    maxBytes: 8 * 1024 * 1024,
    maxSizeMb: 8,
    acceptedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'],
    acceptedFormatsEn: 'PNG, JPG, WebP, or SVG',
    acceptedFormatsAr: 'PNG أو JPG أو WebP أو SVG',
    isImageOnly: true,
  },
  ADMIN_FAVICON: {
    id: 'admin_favicon',
    maxBytes: 8 * 1024 * 1024,
    maxSizeMb: 8,
    acceptedMimeTypes: ['image/png', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/svg+xml'],
    acceptedFormatsEn: 'PNG, WebP, ICO, or SVG',
    acceptedFormatsAr: 'PNG أو WebP أو ICO أو SVG',
    isImageOnly: true,
  },
  ADMIN_THUMBNAIL: {
    id: 'admin_thumbnail',
    maxBytes: 8 * 1024 * 1024,
    maxSizeMb: 8,
    acceptedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    acceptedFormatsEn: 'PNG, JPG, or WebP',
    acceptedFormatsAr: 'PNG أو JPG أو WebP',
    isImageOnly: true,
  },
};

export interface ErrorMeta {
  maxSizeMb?: number;
  acceptedFormatsEn?: string;
  acceptedFormatsAr?: string;
  isImageOnly?: boolean;
  retryAfterSeconds?: number;
  field?: string;
}

export interface LocalizedFieldError {
  ar: string;
  en: string;
}

export interface SmartErrorPayload {
  code: AppErrorCode;
  error: string;
  messageAr: string;
  messageEn: string;
  hintAr?: string;
  hintEn?: string;
  fieldErrors?: Record<string, LocalizedFieldError>;
  meta?: ErrorMeta;
}

export interface ResolvedSmartError {
  code: AppErrorCode;
  title: string;
  message: string;
  hint: string;
  fullText: string;
  fieldErrors: Record<string, string>;
}

interface CatalogTemplate {
  titleAr: string;
  titleEn: string;
  messageAr: (meta?: ErrorMeta) => string;
  messageEn: (meta?: ErrorMeta) => string;
  hintAr?: (meta?: ErrorMeta) => string;
  hintEn?: (meta?: ErrorMeta) => string;
}

const ERROR_CATALOG: Record<AppErrorCode, CatalogTemplate> = {
  AUTH_REQUIRED: {
    titleAr: 'تسجيل الدخول مطلوب',
    titleEn: 'Sign In Required',
    messageAr: () => 'يجب تسجيل الدخول للوصول إلى هذه الصفحة أو تنفيذ هذا الإجراء.',
    messageEn: () => 'You need to sign in to access this feature.',
    hintAr: () => 'سجّل الدخول بحسابك ثم أعد المحاولة.',
    hintEn: () => 'Please sign in to your account and try again.',
  },
  SESSION_EXPIRED: {
    titleAr: 'انتهت صلاحية الجلسة',
    titleEn: 'Session Expired',
    messageAr: () => 'انتهت صلاحية جلستك الحالية لحماية حسابك.',
    messageEn: () => 'Your session has expired.',
    hintAr: () => 'يرجى تسجيل الدخول مرة أخرى للمتابعة.',
    hintEn: () => 'Please log in again to continue.',
  },
  INVALID_CREDENTIALS: {
    titleAr: 'بيانات الدخول غير صحيحة',
    titleEn: 'Incorrect Sign-In Details',
    messageAr: () => 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
    messageEn: () => 'The email or password you entered is incorrect.',
    hintAr: () => 'تأكد من كتابة البريد وكلمة المرور بشكل صحيح أو استخدم استعادة كلمة المرور.',
    hintEn: () => 'Check your email and password, or use Forgot Password to reset it.',
  },
  EMAIL_NOT_VERIFIED: {
    titleAr: 'البريد الإلكتروني غير مُفعّل',
    titleEn: 'Email Verification Required',
    messageAr: () => 'لم يتم تأكيد بريدك الإلكتروني بعد.',
    messageEn: () => 'Your email address has not been verified yet.',
    hintAr: () => 'افتح رابط التفعيل المرسل إلى بريدك الإلكتروني (تحقق من البريد العشوائي أيضاً) ثم سجّل الدخول.',
    hintEn: () => 'Open the verification link sent to your inbox (check spam/junk too), then sign in.',
  },
  EMAIL_ALREADY_EXISTS: {
    titleAr: 'البريد الإلكتروني مسجّل مسبقاً',
    titleEn: 'Email Already Registered',
    messageAr: () => 'يوجد حساب مسجّل بالفعل بهذا البريد الإلكتروني.',
    messageEn: () => 'An account with this email address already exists.',
    hintAr: () => 'جرّب تسجيل الدخول أو استخدم خيار استعادة كلمة المرور.',
    hintEn: () => 'Try signing in instead, or reset your password if you forgot it.',
  },
  ACCOUNT_SUSPENDED: {
    titleAr: 'الحساب موقوف',
    titleEn: 'Account Suspended',
    messageAr: () => 'تم إيقاف هذا الحساب مؤقتاً من قبل الإدارة.',
    messageEn: () => 'This account has been suspended by an administrator.',
    hintAr: () => 'تواصل مع إدارة المنصة إذا كنت تعتقد أن ذلك حدث عن طريق الخطأ.',
    hintEn: () => 'Please contact platform support if you believe this is a mistake.',
  },
  ACCOUNT_INACTIVE: {
    titleAr: 'الحساب غير نشط',
    titleEn: 'Account Inactive',
    messageAr: () => 'هذا الحساب غير مفعل حالياً.',
    messageEn: () => 'This account is currently inactive.',
    hintAr: () => 'تواصل مع الإدارة لتفعيل حسابك.',
    hintEn: () => 'Please contact an administrator to reactivate your account.',
  },
  REGISTRATION_DISABLED: {
    titleAr: 'التسجيل متوقف مؤقتاً',
    titleEn: 'Registration Disabled',
    messageAr: () => 'تسجيل الحسابات الجديدة متوقف حالياً بقرار من الإدارة.',
    messageEn: () => 'New account registration is currently disabled by the platform administrator.',
    hintAr: () => 'إذا كان لديك حساب بالفعل يمكنك تسجيل الدخول، أو حاول لاحقاً.',
    hintEn: () => 'You can sign in if you already have an account, or check back later.',
  },
  RESET_TOKEN_INVALID: {
    titleAr: 'رابط الاستعادة غير صالح',
    titleEn: 'Invalid Reset Link',
    messageAr: () => 'رابط أو رمز إعادة تعيين كلمة المرور غير صالح أو انتهت صلاحيته.',
    messageEn: () => 'This password reset link or token is invalid or has expired.',
    hintAr: () => 'اطلب رابط إعادة تعيين جديداً من صفحة استعادة كلمة المرور.',
    hintEn: () => 'Request a fresh reset link from the Forgot Password page.',
  },
  WEAK_PASSWORD: {
    titleAr: 'كلمة المرور قصيرة أو ضعيفة',
    titleEn: 'Weak Password',
    messageAr: () => 'كلمة المرور يجب أن تحتوي على 6 أحرف على الأقل.',
    messageEn: () => 'Password must be at least 6 characters long.',
    hintAr: () => 'اختر كلمة مرور أقوى تجمع بين الحروف والأرقام.',
    hintEn: () => 'Choose a stronger password combining letters and numbers.',
  },
  BOOTSTRAP_LOCKED: {
    titleAr: 'الحساب الأساسي مهيّأ مسبقاً',
    titleEn: 'Super Admin Already Exists',
    messageAr: () => 'تم إعداد حساب المدير الأعلى مسبقاً ولا يمكن إعادة تهيئته.',
    messageEn: () => 'A Super Admin account has already been set up.',
    hintAr: () => 'سجّل الدخول بحساب المدير الأعلى من صفحة تسجيل الدخول.',
    hintEn: () => 'Sign in with the existing Super Admin credentials on the login page.',
  },
  INVALID_BOOTSTRAP_PASSCODE: {
    titleAr: 'رمز التهيئة غير صحيح',
    titleEn: 'Invalid Setup Passcode',
    messageAr: () => 'رمز تهيئة المدير الأعلى غير صحيح.',
    messageEn: () => 'The Super Admin setup passcode you entered is incorrect.',
    hintAr: () => 'تحقق من رمز التهيئة المضبوط في إعدادات الخادم وأعد المحاولة.',
    hintEn: () => 'Verify the configured setup passcode and try again.',
  },
  PERMISSION_DENIED: {
    titleAr: 'صلاحية غير كافية',
    titleEn: 'Permission Denied',
    messageAr: () => 'ليس لديك الصلاحية لتنفيذ هذا الإجراء.',
    messageEn: () => "You don't have permission to perform this action.",
    hintAr: () => 'تأكد من استخدام الحساب المناسب أو تواصل مع المدير إذا كنت بحاجة لهذه الصلاحية.',
    hintEn: () => 'Make sure you are signed in with the right role or ask an administrator for access.',
  },
  TEACHER_NOT_APPROVED: {
    titleAr: 'الحساب بانتظار الاعتماد',
    titleEn: 'Account Pending Approval',
    messageAr: () => 'لا يمكنك نشر أو تعديل الدورات حتى تتم الموافقة على حساب المعلم الخاص بك.',
    messageEn: () => 'Your teacher account must be approved before managing courses.',
    hintAr: () => 'يرجى انتظار مراجعة الإدارة لطلبك.',
    hintEn: () => 'Please wait for an administrator to review and approve your teacher account.',
  },
  ENROLLMENT_REQUIRED: {
    titleAr: 'الاشتراك في الدورة مطلوب',
    titleEn: 'Course Enrollment Required',
    messageAr: () => 'يجب التسجيل في هذه الدورة أولاً للوصول إلى هذا المحتوى.',
    messageEn: () => 'You must enroll in this course before accessing this content.',
    hintAr: () => 'اضغط على زر التسجيل في صفحة الدورة ثم أعد المحاولة.',
    hintEn: () => 'Enroll in the course from the course page and try again.',
  },
  FRIENDSHIP_REQUIRED: {
    titleAr: 'الصداقة مطلوبة',
    titleEn: 'Friendship Required',
    messageAr: () => 'تتيح إعدادات الخصوصية المراسلة للأصدقاء المعتمدين فقط.',
    messageEn: () => 'Messaging this user requires an accepted friendship connection.',
    hintAr: () => 'أرسل طلب صداقة وانتظر قبوله قبل بدء المحادثة.',
    hintEn: () => 'Send a friend request and wait for it to be accepted first.',
  },
  USER_BLOCKED: {
    titleAr: 'التفاعل غير متاح',
    titleEn: 'Interaction Unavailable',
    messageAr: () => 'لا يمكن إتمام هذا الإجراء بسبب وجود حظر بين الحسابين.',
    messageEn: () => 'This action is blocked because one of the accounts has blocked the other.',
    hintAr: () => 'يمكنك مراجعة قائمة المستخدمين المحظورين من صفحة الأصدقاء.',
    hintEn: () => 'You can manage blocked accounts from the Friends page.',
  },
  CANNOT_MODIFY_SELF: {
    titleAr: 'إجراء غير مسموح على حسابك',
    titleEn: 'Action Not Allowed on Own Account',
    messageAr: () => 'لا يمكنك تعديل دور أو حالة حسابك الخاص أو حذفه من هنا.',
    messageEn: () => 'You cannot change your own role, suspend yourself, or delete your own account here.',
    hintAr: () => 'استخدم صفحة الملف الشخصي لتحديث بياناتك أو اطلب من مدير أعلى آخر.',
    hintEn: () => 'Use your profile page to update your details, or ask another Super Admin.',
  },
  LAST_SUPER_ADMIN: {
    titleAr: 'لا يمكن إزالة آخر مدير أعلى',
    titleEn: 'Last Super Admin Protected',
    messageAr: () => 'يجب أن يبقى مدير أعلى نشط واحد على الأقل لإدارة المنصة.',
    messageEn: () => 'At least one active Super Admin must remain on the platform.',
    hintAr: () => 'قم بترقية مدير أعلى آخر أولاً قبل تغيير دور أو إيقاف هذا الحساب.',
    hintEn: () => 'Promote another Super Admin first before modifying this account.',
  },
  MODERATION_FORBIDDEN: {
    titleAr: 'محتوى غير مسموح به',
    titleEn: 'Content Blocked by Moderation',
    messageAr: () => 'يحتوي النص المدخل على عبارات مخالفة لسياسة المنصة.',
    messageEn: () => 'Your message contains restricted words that violate community guidelines.',
    hintAr: () => 'يرجى تعديل الصياغة باستخدام لغة محترمة وإعادة المحاولة.',
    hintEn: () => 'Please revise the text respectfully and try again.',
  },
  VALIDATION_ERROR: {
    titleAr: 'بيانات غير مكتملة أو غير صالحة',
    titleEn: 'Invalid Form Details',
    messageAr: () => 'بعض الحقول المدخلة غير صالحة أو ناقصة.',
    messageEn: () => 'Some of the information you entered is incomplete or invalid.',
    hintAr: () => 'راجع الحقول المميزة أدناه وصحّحها ثم أعد المحاولة.',
    hintEn: () => 'Please review the highlighted fields and try again.',
  },
  INVALID_EMAIL: {
    titleAr: 'بريد إلكتروني غير صالح',
    titleEn: 'Invalid Email Address',
    messageAr: () => 'يرجى إدخال عنوان بريد إلكتروني صحيح.',
    messageEn: () => 'Please enter a valid email address.',
    hintAr: () => 'تأكد من كتابة البريد بصيغة صحيحة مثل name@example.com.',
    hintEn: () => 'Make sure the email looks like name@example.com without spaces.',
  },
  INVALID_PASSWORD_LENGTH: {
    titleAr: 'كلمة المرور غير صالحة',
    titleEn: 'Password Too Short',
    messageAr: () => 'يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.',
    messageEn: () => 'Your password must be at least 6 characters long.',
    hintAr: () => 'أدخل 6 أحرف أو أكثر ثم أعد المحاولة.',
    hintEn: () => 'Enter at least 6 characters and try again.',
  },
  INVALID_FRIENDSHIP_CODE: {
    titleAr: 'رمز الصداقة غير صالح',
    titleEn: 'Invalid Friendship Code',
    messageAr: () => 'صيغة رمز الصداقة غير صحيحة.',
    messageEn: () => 'The friendship code format is invalid.',
    hintAr: () => 'أدخل الرمز المكون من 3 أحرف إنجليزية كبيرة متبوعة بـ 4 أرقام مثل ABC1234.',
    hintEn: () => 'Enter 3 uppercase letters followed by 4 digits, such as ABC1234.',
  },
  INVALID_SLUG: {
    titleAr: 'المعرّف النصي غير صالح',
    titleEn: 'Invalid URL Slug',
    messageAr: () => 'يجب أن يحتوي المعرّف النصي على حروف إنجليزية صغيرة وأرقام وشرطات فقط.',
    messageEn: () => 'The slug may only contain lowercase letters, numbers, and hyphens.',
    hintAr: () => 'استخدم صيغة مثل about-us أو privacy-policy.',
    hintEn: () => 'Use lowercase letters, digits, and hyphens like about-us.',
  },
  EMPTY_MESSAGE: {
    titleAr: 'الرسالة فارغة',
    titleEn: 'Message Cannot Be Empty',
    messageAr: () => 'اكتب نص الرسالة قبل الإرسال أو الحفظ.',
    messageEn: () => 'Please enter a message before sending or saving.',
    hintAr: () => 'أضف محتوى الرسالة ثم اضغط إرسال.',
    hintEn: () => 'Type your message and try again.',
  },
  INVALID_INPUT: {
    titleAr: 'مدخلات غير صالحة',
    titleEn: 'Invalid Input',
    messageAr: () => 'القيم المدخلة لا تطابق الصيغة المطلوبة.',
    messageEn: () => 'The submitted input does not match the required format.',
    hintAr: () => 'تحقق من الحقول المطلوبة وأعد المحاولة.',
    hintEn: () => 'Check the required fields and submit again.',
  },
  INVALID_JSON: {
    titleAr: 'تعذر قراءة البيانات',
    titleEn: 'Invalid Request Data',
    messageAr: () => 'تنسيق البيانات المرسلة غير صالح.',
    messageEn: () => 'The submitted data format is malformed.',
    hintAr: () => 'حدّث الصفحة وأعد المحاولة.',
    hintEn: () => 'Refresh the page and submit your changes again.',
  },
  FILE_TOO_LARGE: {
    titleAr: 'حجم الملف كبير جداً',
    titleEn: 'File Too Large',
    messageAr: (meta) => {
      const noun = meta?.isImageOnly ? 'هذه الصورة كبيرة جداً' : 'هذا الملف كبير جداً';
      return meta?.maxSizeMb
        ? `${noun}. الحد الأقصى المسموح به هو ${meta.maxSizeMb} ميجابايت.`
        : `${noun}. يرجى اختيار ملف أصغر حجماً.`;
    },
    messageEn: (meta) => {
      const noun = meta?.isImageOnly ? 'This image is too large' : 'This file is too large';
      return meta?.maxSizeMb
        ? `${noun}. Maximum allowed size is ${meta.maxSizeMb} MB.`
        : `${noun}. Please choose a smaller file.`;
    },
    hintAr: (meta) =>
      meta?.maxSizeMb
        ? `اضغط الملف أو اختر ملفاً لا يتجاوز ${meta.maxSizeMb} ميجابايت.`
        : 'اختر ملفاً أصغر حجماً ثم أعد الرفع.',
    hintEn: (meta) =>
      meta?.maxSizeMb
        ? `Compress the file or pick one under ${meta.maxSizeMb} MB.`
        : 'Choose a smaller file and try uploading again.',
  },
  UNSUPPORTED_FILE_TYPE: {
    titleAr: 'صيغة الملف غير مدعومة',
    titleEn: 'Unsupported File Format',
    messageAr: (meta) =>
      meta?.acceptedFormatsAr
        ? `صيغة هذا الملف غير مدعومة. يرجى رفع ملف بصيغة ${meta.acceptedFormatsAr}.`
        : 'صيغة هذا الملف غير مدعومة.',
    messageEn: (meta) =>
      meta?.acceptedFormatsEn
        ? `This file format is not supported. Please upload ${meta.acceptedFormatsEn}.`
        : 'This file format is not supported.',
    hintAr: (meta) =>
      meta?.acceptedFormatsAr
        ? `الصيغ المقبولة هنا هي: ${meta.acceptedFormatsAr}.`
        : 'اختر ملفاً بالصيغة المناسبة ثم أعد المحاولة.',
    hintEn: (meta) =>
      meta?.acceptedFormatsEn
        ? `Accepted formats here: ${meta.acceptedFormatsEn}.`
        : 'Select a supported file format and try again.',
  },
  NO_FILE_SELECTED: {
    titleAr: 'لم يتم اختيار ملف',
    titleEn: 'No File Selected',
    messageAr: () => 'يرجى اختيار ملف للرفع أولاً.',
    messageEn: () => 'Please choose a file to upload first.',
    hintAr: (meta) =>
      meta?.acceptedFormatsAr && meta?.maxSizeMb
        ? `اختر ملفاً (${meta.acceptedFormatsAr}) بحجم لا يتجاوز ${meta.maxSizeMb} ميجابايت.`
        : 'اضغط على زر اختيار الملف وحدد ملفاً من جهازك.',
    hintEn: (meta) =>
      meta?.acceptedFormatsEn && meta?.maxSizeMb
        ? `Pick a ${meta.acceptedFormatsEn} file up to ${meta.maxSizeMb} MB.`
        : 'Select a file from your device and try again.',
  },
  UPLOAD_FAILED: {
    titleAr: 'تعذر رفع الملف',
    titleEn: 'File Upload Failed',
    messageAr: () => 'لم نتمكن من رفع الملف وحفظه.',
    messageEn: () => "We couldn't upload and save this file.",
    hintAr: (meta) =>
      meta?.acceptedFormatsAr && meta?.maxSizeMb
        ? `تأكد من الاتصال بالإنترنت ومن أن الملف بصيغة ${meta.acceptedFormatsAr} ولا يتجاوز ${meta.maxSizeMb} ميجابايت.`
        : 'تحقق من الملف واتصالك بالإنترنت ثم أعد المحاولة.',
    hintEn: (meta) =>
      meta?.acceptedFormatsEn && meta?.maxSizeMb
        ? `Check your connection and ensure the file is ${meta.acceptedFormatsEn} under ${meta.maxSizeMb} MB.`
        : 'Check the file and your connection, then try again.',
  },
  NOT_FOUND: {
    titleAr: 'العنصر غير موجود',
    titleEn: 'Item Not Found',
    messageAr: () => 'لم نتمكن من العثور على العنصر المطلوب. ربما تم حذفه أو تغييره.',
    messageEn: () => "We couldn't find what you requested. It may have been removed or moved.",
    hintAr: () => 'حدّث الصفحة لعرض أحدث البيانات المتوفرة.',
    hintEn: () => 'Refresh the page to view the latest available items.',
  },
  DUPLICATE_ENTRY: {
    titleAr: 'البيانات مسجّلة مسبقاً',
    titleEn: 'Duplicate Entry',
    messageAr: () => 'يوجد سجل مطابق لهذه القيمة بالفعل.',
    messageEn: () => 'A record with these details already exists.',
    hintAr: () => 'استخدم قيمة مختلفة أو حدّث السجل الموجود.',
    hintEn: () => 'Use a different value or update the existing record.',
  },
  CONFLICT: {
    titleAr: 'تعارض في البيانات',
    titleEn: 'Action Conflict',
    messageAr: () => 'لا يمكن إتمام هذا الإجراء لتعارضه مع بيانات مرتبطة حالياً.',
    messageEn: () => 'This action conflicts with the current state or linked records.',
    hintAr: () => 'حدّث الصفحة وتأكد من عدم ارتباط هذا العنصر بسجلات أخرى.',
    hintEn: () => 'Refresh the page and check for linked records before trying again.',
  },
  DB_READ_FAILED: {
    titleAr: 'تعذر تحميل البيانات',
    titleEn: 'Could Not Load Data',
    messageAr: () => 'تعذر جلب البيانات المطلوبة في الوقت الحالي.',
    messageEn: () => "We couldn't load this data right now.",
    hintAr: () => 'أعد المحاولة بعد قليل أو حدّث الصفحة.',
    hintEn: () => 'Please try again in a moment or reload the page.',
  },
  DB_WRITE_FAILED: {
    titleAr: 'تعذر حفظ التغييرات',
    titleEn: 'Could Not Save Changes',
    messageAr: () => 'لم نتمكن من حفظ التغييرات في قاعدة البيانات.',
    messageEn: () => "We couldn't save your changes. Please try again.",
    hintAr: () => 'تأكد من صحة البيانات المدخلة ثم أعد المحاولة.',
    hintEn: () => 'Verify your inputs and try saving again.',
  },
  DB_SCHEMA_NOT_READY: {
    titleAr: 'قاعدة البيانات تحتاج إلى تهيئة',
    titleEn: 'Database Setup Required',
    messageAr: () => 'جداول قاعدة البيانات في Supabase لم يتم إنشاؤها بعد (مثل جدول profiles).',
    messageEn: () => 'The Supabase database tables have not been created yet.',
    hintAr: () => 'افتح محرر SQL في لوحة Supabase وشغّل ملف التهيئة (setup_all.sql) ثم أعد المحاولة.',
    hintEn: () => 'Open the SQL Editor in your Supabase Dashboard, run the setup_all.sql script, and try again.',
  },
  NETWORK_ERROR: {
    titleAr: 'فقدان الاتصال بالخادم',
    titleEn: 'Connection Lost',
    messageAr: () => 'انقطع الاتصال أو تعذر الوصول إلى الخادم.',
    messageEn: () => 'Connection lost. Please check your internet connection and try again.',
    hintAr: () => 'تأكد من اتصالك بالإنترنت ثم أعد المحاولة.',
    hintEn: () => 'Check your internet connection and try again.',
  },
  OFFLINE_ERROR: {
    titleAr: 'لا يوجد اتصال بالإنترنت',
    titleEn: 'You Are Offline',
    messageAr: () => 'جهازك غير متصل بالإنترنت حالياً.',
    messageEn: () => 'Your device appears to be offline.',
    hintAr: () => 'أعد الاتصال بشبكة الإنترنت ثم حاول مجدداً.',
    hintEn: () => 'Reconnect to the internet and try again.',
  },
  TIMEOUT_ERROR: {
    titleAr: 'انتهت مهلة الطلب',
    titleEn: 'Request Timed Out',
    messageAr: () => 'استغرق الخادم وقتاً أطول من المعتاد للاستجابة.',
    messageEn: () => 'The request took too long to complete.',
    hintAr: () => 'تحقق من سرعة اتصالك بالإنترنت وأعد المحاولة.',
    hintEn: () => 'Check your connection stability and try again.',
  },
  RATE_LIMITED: {
    titleAr: 'محاولات كثيرة جداً',
    titleEn: 'Too Many Requests',
    messageAr: () => 'قمت بعدة محاولات متتالية خلال وقت قصير.',
    messageEn: () => 'You have made too many attempts in a short time.',
    hintAr: (meta) =>
      meta?.retryAfterSeconds
        ? `يرجى الانتظار ${meta.retryAfterSeconds} ثانية ثم إعادة المحاولة.`
        : 'يرجى الانتظار قليلاً ثم إعادة المحاولة.',
    hintEn: (meta) =>
      meta?.retryAfterSeconds
        ? `Please wait ${meta.retryAfterSeconds} seconds before trying again.`
        : 'Please wait a short moment before trying again.',
  },
  PAYLOAD_TOO_LARGE: {
    titleAr: 'حجم البيانات كبير جداً',
    titleEn: 'Submission Too Large',
    messageAr: () => 'حجم البيانات المرسلة يتجاوز الحد المسموح به.',
    messageEn: () => 'The submitted payload exceeds the maximum allowed size.',
    hintAr: () => 'قلّل حجم الملفات أو النصوص المرسلة ثم أعد المحاولة.',
    hintEn: () => 'Reduce the size of attached data or files and try again.',
  },
  SERVICE_UNAVAILABLE: {
    titleAr: 'الخدمة غير متاحة مؤقتاً',
    titleEn: 'Service Temporarily Unavailable',
    messageAr: () => 'الخدمة المطلوبة غير متاحة أو متوقفة مؤقتاً للصيانة.',
    messageEn: () => 'This service is temporarily unavailable.',
    hintAr: () => 'حاول مرة أخرى بعد قليل.',
    hintEn: () => 'Please wait a moment and try again.',
  },
  INTERNAL_ERROR: {
    titleAr: 'تعذر إتمام العملية',
    titleEn: 'Operation Could Not Be Completed',
    messageAr: () => 'تعذر إتمام العملية على الخادم.',
    messageEn: () => 'The operation could not be completed right now.',
    hintAr: () => 'أعد المحاولة بعد قليل، وإذا استمرت المشكلة تواصل مع الدعم الفني.',
    hintEn: () => 'Please try again shortly, and contact support if the problem persists.',
  },
  UNKNOWN_ERROR: {
    titleAr: 'تعذر إتمام العملية',
    titleEn: 'Operation Failed',
    messageAr: () => 'تعذر إتمام هذه العملية.',
    messageEn: () => 'The operation could not be completed.',
    hintAr: () => 'يرجى المحاولة مرة أخرى، وإذا استمرت المشكلة تواصل مع الدعم.',
    hintEn: () => 'Please try again, and if the issue persists, contact support.',
  },
};

const SENSITIVE_OR_TECHNICAL_PATTERNS: RegExp[] = [
  /\bat\s+[\w.$<>]+\s*\([^)]*:\d+:\d+\)/i,
  /\/(?:app|src|home|usr|var|node_modules)\//i,
  /\bSQLITE_[A-Z_]+\b/,
  /\bPGRST\d+\b/,
  /\bPostgresError\b/i,
  /\bduplicate key value violates\b/i,
  /\bviolates (?:foreign key|unique|check|not-null) constraint\b/i,
  /\brelation\s+"[^"]+"\s+does not exist\b/i,
  /\bcolumn\s+"[^"]+"\s+does not exist\b/i,
  /\bBearer\s+[A-Za-z0-9\-_.]+/i,
  /\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+/,
  /\b(?:service_role|SUPABASE_SERVICE_ROLE_KEY|SESSION_SECRET|postgres(?:ql)?:\/\/)\b/i,
  /<\s*(?:html|head|body|!DOCTYPE)/i,
];

export function isSensitiveOrTechnicalText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return SENSITIVE_OR_TECHNICAL_PATTERNS.some((re) => re.test(trimmed));
}

export function sanitizeUserVisibleText(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || isSensitiveOrTechnicalText(trimmed)) return null;
  return trimmed;
}

export function buildSmartErrorPayload(
  code: AppErrorCode,
  options?: {
    overrideAr?: string;
    overrideEn?: string;
    hintOverrideAr?: string;
    hintOverrideEn?: string;
    fieldErrors?: Record<string, LocalizedFieldError>;
    meta?: ErrorMeta;
  }
): SmartErrorPayload {
  const tpl = ERROR_CATALOG[code] || ERROR_CATALOG.UNKNOWN_ERROR;
  const messageAr = options?.overrideAr || tpl.messageAr(options?.meta);
  const messageEn = options?.overrideEn || tpl.messageEn(options?.meta);
  const hintAr = options?.hintOverrideAr || tpl.hintAr?.(options?.meta);
  const hintEn = options?.hintOverrideEn || tpl.hintEn?.(options?.meta);
  return {
    code,
    error: messageEn,
    messageAr,
    messageEn,
    hintAr,
    hintEn,
    fieldErrors: options?.fieldErrors,
    meta: options?.meta,
  };
}

export function isSmartErrorPayload(value: unknown): value is SmartErrorPayload {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.code === 'string' &&
    obj.code in ERROR_CATALOG &&
    typeof obj.messageAr === 'string' &&
    typeof obj.messageEn === 'string'
  );
}

export function classifyRawError(err: unknown, httpStatus?: number): {
  code: AppErrorCode;
  meta?: ErrorMeta;
} {
  if (isSmartErrorPayload(err)) {
    return { code: err.code, meta: err.meta };
  }

  const obj = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const errCode = typeof obj?.code === 'string' ? obj.code : '';
  const errType = typeof obj?.type === 'string' ? obj.type : '';
  const errName = err instanceof Error ? err.name : typeof obj?.name === 'string' ? obj.name : '';
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : typeof obj?.message === 'string'
      ? obj.message
      : typeof obj?.error === 'string'
      ? obj.error
      : '';
  const msg = rawMessage.toLowerCase();

  // Multer & Express body parser codes
  if (errCode === 'LIMIT_FILE_SIZE' || errType === 'entity.too.large') {
    return { code: errType === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'FILE_TOO_LARGE' };
  }
  if (errCode === 'LIMIT_UNEXPECTED_FILE' || errCode === 'LIMIT_PART_COUNT' || errCode === 'LIMIT_FIELD_COUNT') {
    return { code: 'UPLOAD_FAILED' };
  }
  if (errType === 'entity.parse.failed' || (err instanceof SyntaxError && msg.includes('json'))) {
    return { code: 'INVALID_JSON' };
  }

  // Postgres / Supabase PostgREST error codes
  if (
    errCode === 'PGRST205' ||
    errCode === 'PGRST204' ||
    errCode === '42P01' ||
    errCode === '42703' ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    (msg.includes('column') && msg.includes('does not exist'))
  ) {
    return { code: 'DB_SCHEMA_NOT_READY' };
  }
  if (errCode === '23505' || errCode === 'SQLITE_CONSTRAINT_UNIQUE' || msg.includes('duplicate key value')) {
    return { code: 'DUPLICATE_ENTRY' };
  }
  if (errCode === '23503' || errCode === 'SQLITE_CONSTRAINT_FOREIGNKEY' || msg.includes('foreign key')) {
    return { code: 'CONFLICT' };
  }
  if (errCode === 'PGRST116') {
    return { code: 'NOT_FOUND' };
  }
  if (errCode === '22P02' || errCode === '23502' || errCode === '23514') {
    return { code: 'VALIDATION_ERROR' };
  }
  if (errCode === '42501') {
    return { code: 'PERMISSION_DENIED' };
  }
  if (errCode === 'SQLITE_BUSY') {
    return { code: 'DB_WRITE_FAILED' };
  }

  // Network & timeouts
  if (errName === 'AbortError' || msg.includes('timed out') || msg.includes('timeout')) {
    return { code: 'TIMEOUT_ERROR' };
  }
  if (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('load failed')
  ) {
    return { code: 'NETWORK_ERROR' };
  }

  // Supabase Auth & common auth messages
  if (msg.includes('invalid login credentials') || msg.includes('invalid_credentials')) {
    return { code: 'INVALID_CREDENTIALS' };
  }
  if (msg.includes('email not confirmed')) {
    return { code: 'EMAIL_NOT_VERIFIED' };
  }
  if (msg.includes('user already registered') || msg.includes('already been registered')) {
    return { code: 'EMAIL_ALREADY_EXISTS' };
  }
  if (msg.includes('password should be at least') || msg.includes('weak_password')) {
    return { code: 'WEAK_PASSWORD' };
  }
  if (msg.includes('unable to validate email') || msg.includes('invalid email')) {
    return { code: 'INVALID_EMAIL' };
  }
  if (msg.includes('for security purposes, you can only request this after') || msg.includes('rate limit')) {
    const match = msg.match(/after\s+(\d+)\s+second/);
    return {
      code: 'RATE_LIMITED',
      meta: match ? { retryAfterSeconds: Number(match[1]) } : undefined,
    };
  }
  if (
    msg.includes('jwt expired') ||
    msg.includes('invalid jwt') ||
    msg.includes('invalid or expired session token') ||
    msg.includes('auth session missing') ||
    msg.includes('refresh token')
  ) {
    return { code: 'SESSION_EXPIRED' };
  }
  if (msg.includes('authentication required')) {
    return { code: 'AUTH_REQUIRED' };
  }
  if (msg.includes('suspended')) {
    return { code: 'ACCOUNT_SUSPENDED' };
  }
  if (msg.includes('inactive')) {
    return { code: 'ACCOUNT_INACTIVE' };
  }
  if (msg.includes('permission') || msg.includes('forbidden') || msg.includes('unauthorized role')) {
    return { code: 'PERMISSION_DENIED' };
  }
  if (msg.includes('unsupported file') || msg.includes('file type') || msg.includes('mime')) {
    return { code: 'UNSUPPORTED_FILE_TYPE' };
  }
  if (msg.includes('file too large') || msg.includes('max file size')) {
    return { code: 'FILE_TOO_LARGE' };
  }

  // HTTP status fallbacks when no specific error code matched
  if (httpStatus === 401) return { code: 'SESSION_EXPIRED' };
  if (httpStatus === 403) return { code: 'PERMISSION_DENIED' };
  if (httpStatus === 404) return { code: 'NOT_FOUND' };
  if (httpStatus === 409) return { code: 'CONFLICT' };
  if (httpStatus === 413) return { code: 'PAYLOAD_TOO_LARGE' };
  if (httpStatus === 422 || httpStatus === 400) return { code: 'VALIDATION_ERROR' };
  if (httpStatus === 429) return { code: 'RATE_LIMITED' };
  if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) return { code: 'SERVICE_UNAVAILABLE' };
  if (httpStatus && httpStatus >= 500) return { code: 'INTERNAL_ERROR' };

  return { code: 'UNKNOWN_ERROR' };
}

export function resolveSmartError(
  input: unknown,
  lang: Language,
  fallback?: { code?: AppErrorCode; status?: number; meta?: ErrorMeta }
): ResolvedSmartError {
  if (isSmartErrorPayload(input)) {
    const tpl = ERROR_CATALOG[input.code] || ERROR_CATALOG.UNKNOWN_ERROR;
    const message = lang === 'ar' ? input.messageAr : input.messageEn;
    const hint = (lang === 'ar' ? input.hintAr : input.hintEn) || (lang === 'ar' ? tpl.hintAr?.(input.meta) : tpl.hintEn?.(input.meta)) || '';
    const title = lang === 'ar' ? tpl.titleAr : tpl.titleEn;
    const fieldErrors: Record<string, string> = {};
    if (input.fieldErrors) {
      for (const [k, v] of Object.entries(input.fieldErrors)) {
        fieldErrors[k] = lang === 'ar' ? v.ar : v.en;
      }
    }
    return {
      code: input.code,
      title,
      message,
      hint,
      fullText: hint ? `${message} ${hint}` : message,
      fieldErrors,
    };
  }

  // Inspect structured ApiError-like objects
  if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    if (typeof obj.code === 'string' && obj.code in ERROR_CATALOG && (obj.messageAr || obj.messageEn)) {
      const code = obj.code as AppErrorCode;
      const tpl = ERROR_CATALOG[code];
      const meta = (obj.meta as ErrorMeta | undefined) || fallback?.meta;
      const message = String(lang === 'ar' ? obj.messageAr || tpl.messageAr(meta) : obj.messageEn || tpl.messageEn(meta));
      const hint = String(
        (lang === 'ar' ? obj.hintAr : obj.hintEn) || (lang === 'ar' ? tpl.hintAr?.(meta) : tpl.hintEn?.(meta)) || ''
      );
      const rawFieldErrors = obj.fieldErrors as Record<string, unknown> | undefined;
      const fieldErrors: Record<string, string> = {};
      if (rawFieldErrors && typeof rawFieldErrors === 'object') {
        for (const [k, v] of Object.entries(rawFieldErrors)) {
          if (typeof v === 'string') fieldErrors[k] = v;
          else if (v && typeof v === 'object') {
            const loc = v as Partial<LocalizedFieldError>;
            fieldErrors[k] = lang === 'ar' ? loc.ar || loc.en || '' : loc.en || loc.ar || '';
          }
        }
      }
      return {
        code,
        title: lang === 'ar' ? tpl.titleAr : tpl.titleEn,
        message,
        hint,
        fullText: hint ? `${message} ${hint}` : message,
        fieldErrors,
      };
    }
  }

  const httpStatus =
    fallback?.status ??
    (input && typeof input === 'object' && typeof (input as { status?: unknown }).status === 'number'
      ? ((input as { status: number }).status)
      : undefined);

  const classified = classifyRawError(input, httpStatus);
  const code =
    classified.code !== 'UNKNOWN_ERROR'
      ? classified.code
      : fallback?.code || 'UNKNOWN_ERROR';
  const meta = classified.meta || fallback?.meta;
  const tpl = ERROR_CATALOG[code] || ERROR_CATALOG.UNKNOWN_ERROR;

  const message = lang === 'ar' ? tpl.messageAr(meta) : tpl.messageEn(meta);
  const hint = (lang === 'ar' ? tpl.hintAr?.(meta) : tpl.hintEn?.(meta)) || '';
  return {
    code,
    title: lang === 'ar' ? tpl.titleAr : tpl.titleEn,
    message,
    hint,
    fullText: hint ? `${message} ${hint}` : message,
    fieldErrors: {},
  };
}

export function formatZodIssueToLocalized(issue: {
  path?: ReadonlyArray<PropertyKey>;
  code?: string;
  message?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
}): LocalizedFieldError {
  const field = String(issue.path?.[0] || '');
  const lowerMsg = (issue.message || '').toLowerCase();
  const minNum = issue.minimum !== undefined ? Number(issue.minimum) : undefined;
  const maxNum = issue.maximum !== undefined ? Number(issue.maximum) : undefined;

  if (field === 'email' || lowerMsg.includes('email')) {
    return {
      ar: 'يرجى إدخال عنوان بريد إلكتروني صحيح.',
      en: 'Please enter a valid email address.',
    };
  }
  if (field === 'password' || field === 'newPassword') {
    if (issue.code === 'too_small' && (minNum || 0) >= 6) {
      return {
        ar: `يجب أن تكون كلمة المرور ${minNum} أحرف على الأقل.`,
        en: `Password must be at least ${minNum} characters long.`,
      };
    }
    return {
      ar: 'يرجى إدخال كلمة مرور صالحة.',
      en: 'Please enter a valid password.',
    };
  }
  if (field === 'fullName') {
    return {
      ar: 'يرجى إدخال الاسم الكامل (حرفان على الأقل).',
      en: 'Please enter your full name (at least 2 characters).',
    };
  }
  if (field === 'slug') {
    return {
      ar: 'استخدم حروفاً إنجليزية صغيرة وأرقاماً وشرطات فقط (مثل about-us).',
      en: 'Use lowercase letters, numbers, and hyphens only (e.g. about-us).',
    };
  }
  if (field === 'friendshipCode' || field === 'code') {
    return {
      ar: 'أدخل رمزاً من 3 أحرف كبيرة متبوعة بـ 4 أرقام مثل ABC1234.',
      en: 'Enter 3 uppercase letters followed by 4 digits (e.g. ABC1234).',
    };
  }
  if (issue.code === 'too_small') {
    if (minNum && minNum > 1) {
      return {
        ar: `يجب ألا يقل الإدخال عن ${minNum} أحرف.`,
        en: `Must be at least ${minNum} characters.`,
      };
    }
    return {
      ar: 'هذا الحقل مطلوب ولا يمكن تركه فارغاً.',
      en: 'This field is required.',
    };
  }
  if (issue.code === 'too_big' && maxNum) {
    return {
      ar: `تجاوز الإدخال الحد الأقصى المسموح (${maxNum}).`,
      en: `Must not exceed ${maxNum} characters or items.`,
    };
  }
  if (issue.code === 'invalid_type') {
    return {
      ar: 'قيمة غير مكتملة أو نوع غير صحيح لهذا الحقل.',
      en: 'Invalid or missing value for this field.',
    };
  }
  return {
    ar: 'القيمة المدخلة في هذا الحقل غير صالحة.',
    en: 'Please enter a valid value for this field.',
  };
}
