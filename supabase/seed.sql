-- Structural, non-fake default records for EDU LEARN on Supabase PostgreSQL
-- Zero fake users, zero mock courses, zero fabricated statistics.

insert into public.categories (slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active)
values
  ('programming', 'البرمجة وعلوم الحاسب', 'Programming & CS', 'تطوير الويب والبرمجة وهياكل البيانات', 'Web development, coding, and data structures', 'Code2', 1, true),
  ('engineering', 'الهندسة والتصميم', 'Engineering & Design', 'الهندسة التطبيقية والتصميم الرقمي', 'Applied engineering and digital design', 'Compass', 2, true),
  ('science', 'العلوم والرياضيات', 'Science & Mathematics', 'الفيزياء والكيمياء والرياضيات', 'Physics, chemistry, and mathematics', 'FlaskConical', 3, true),
  ('languages', 'اللغات والتواصل', 'Languages & Communication', 'العربية والإنجليزية ومهارات العرض', 'Arabic, English, and communication skills', 'Languages', 4, true)
on conflict (slug) do nothing;

insert into public.achievements (code, title_ar, title_en, description_ar, description_en, xp_reward)
values
  ('first_lesson', 'الخطوة الأولى', 'First Step', 'أكمل درسك الأول على المنصة', 'Complete your first lesson on EDU LEARN', 25),
  ('quiz_master', 'متقن الاختبارات', 'Quiz Achiever', 'اجتز اختباراً بدرجة 80% أو أكثر', 'Pass a course quiz with 80% or higher', 50),
  ('project_builder', 'صانع المشاريع', 'Project Builder', 'انشر مشروعك الطلابي الأول', 'Publish your first student project', 60),
  ('flashcard_streak', 'ذاكرة متقدة', 'Active Reviewer', 'راجع 10 بطاقات تعليمية باستخدام التكرار المتباعد', 'Review 10 flashcards with spaced repetition', 40)
on conflict (code) do nothing;

insert into public.moderation_dictionary (term, language, severity)
values
  ('fuck', 'en', 'high'),
  ('shit', 'en', 'high'),
  ('idiot', 'en', 'low'),
  ('كلب', 'ar', 'medium'),
  ('حمار', 'ar', 'medium'),
  ('غبي', 'ar', 'low')
on conflict (term) do nothing;

insert into public.platform_settings (key, value_json)
values
  ('registration_enabled', 'true'::jsonb),
  ('maintenance_mode', 'false'::jsonb)
on conflict (key) do nothing;

insert into public.site_settings (
  id, site_name, site_description_ar, site_description_en, slogan_ar, slogan_en,
  logo_url, logo_width, logo_height, favicon_url,
  primary_color, secondary_color, accent_color, navy_color,
  default_theme, font_ar, font_en,
  footer_text_ar, footer_text_en, copyright_ar, copyright_en,
  registration_enabled, maintenance_mode
)
values (
  'default',
  'EDU LEARN',
  'منصة تعليمية تفاعلية متكاملة للطلاب والمعلمين وأولياء الأمور.',
  'A complete interactive learning platform for students, teachers, and parents.',
  'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  'Learn. Build. Grow. Shape Your Future.',
  '/assets/edulearn-logo.webp', 40, 40, '/assets/edulearn-logo.webp',
  '#1769FF', '#00A8FF', '#7547E8', '#071A3D',
  'light', 'Cairo', 'Plus Jakarta Sans',
  'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.',
  'Learn. Build. Grow. Shape Your Future.',
  'EDU LEARN — منصة تعليمية رقمية متكاملة',
  'EDU LEARN — Digital Learning Platform',
  true, false
)
on conflict (id) do nothing;

insert into public.site_pages (slug, title_ar, title_en, description_ar, description_en, is_system, is_visible, sort_order)
values
  ('home', 'الرئيسية', 'Home', 'الصفحة الرئيسية لمنصة EDU LEARN', 'EDU LEARN landing page', true, true, 1),
  ('courses', 'الدورات', 'Courses', 'تصفح الدورات التعليمية المعتمدة', 'Browse published educational courses', true, true, 2),
  ('teachers', 'المعلمون', 'Teachers', 'تعرّف على المعلمين المعتمدين', 'Explore approved educators', true, true, 3),
  ('about', 'عن المنصة', 'About', 'رسالة ورؤية منصة EDU LEARN', 'About EDU LEARN platform', true, true, 4),
  ('faq', 'الأسئلة الشائعة', 'FAQ', 'إجابات حول استخدام المنصة', 'Frequently asked questions', true, true, 5),
  ('contact', 'تواصل معنا', 'Contact', 'إرسال تذكرة دعم أو استفسار', 'Contact platform support', true, true, 6)
on conflict (slug) do nothing;

insert into public.site_sections (
  page_slug, section_key, section_type, title_ar, title_en, subtitle_ar, subtitle_en,
  cta_label_ar, cta_label_en, cta_href, background_style, layout_variant, sort_order, is_visible
)
values
  ('home', 'hero', 'hero', 'تعلّم. ابنِ. تطوّر. اصنع مستقبلك.', 'Learn. Build. Grow. Shape Your Future.',
   'منصة تعليمية تفاعلية متكاملة تجمع بين الدورات المعتمدة والفصول المباشرة والتعلم النشط في بيئة آمنة.',
   'An integrated interactive learning platform combining verified courses, live classrooms, and active study tools.',
   'ابدأ التعلم الآن', 'Start Learning', '/courses', 'brand', 'split', 1, true),
  ('home', 'categories', 'categories_grid', 'تصفح التخصصات التعليمية', 'Explore Academic Disciplines',
   'مسارات واضحة تغطي المهارات الرقمية والهندسية والعلمية واللغوية.',
   'Structured categories covering coding, engineering, sciences, and languages.',
   'استكشف الدورات', 'Browse Courses', '/courses', 'default', 'grid', 2, true),
  ('home', 'courses', 'featured_courses', 'أحدث الدورات المنشورة', 'Latest Published Courses',
   'محتوى تعليمي حقيقي من قاعدة البيانات ينشره المعلمون وإدارة المنصة.',
   'Real database-driven courses published by approved educators and administrators.',
   'عرض جميع الدورات', 'View All Courses', '/courses', 'default', 'grid', 3, true),
  ('home', 'teachers', 'featured_teachers', 'المعلمون المعتمدون', 'Verified Educators',
   'نخبة من المعلمين المعتمدين بعد التحقق الأكاديمي.',
   'Verified educators approved through platform review.',
   'جميع المعلمين', 'All Educators', '/teachers', 'soft', 'grid', 4, true),
  ('home', 'features', 'platform_features', 'أدوات تعلم ذكية لكل دور', 'Smart Tools for Every Role',
   'لوحات مخصصة للطلاب والمعلمين وأولياء الأمور ومساعدي التدريس والإدارة.',
   'Tailored workspaces for students, teachers, parents, teaching assistants, and administrators.',
   'انضم مجاناً', 'Join Free', '/register', 'default', 'grid', 5, true),
  ('home', 'faq', 'faq_accordion', 'الأسئلة الشائعة', 'Frequently Asked Questions',
   'كل ما تحتاج معرفته حول التسجيل والدورات والأمان.',
   'Everything you need to know about registration, courses, and safety.',
   'تواصل معنا', 'Contact Support', '/contact', 'soft', 'stack', 6, true),
  ('home', 'cta', 'cta_banner', 'هل أنت مستعد لبدء رحلتك التعليمية؟', 'Ready to Start Your Learning Journey?',
   'سجّل حسابك الحقيقي الآن وابدأ في استكشاف الدورات والمسارات.',
   'Create your real account today and start exploring courses and career paths.',
   'إنشاء حساب جديد', 'Create Account', '/register', 'navy', 'centered', 7, true)
on conflict (page_slug, section_key) do nothing;

insert into public.site_content (content_key, group_name, element_type, value_ar, value_en)
values
  ('hero.badge', 'home', 'label', 'بيئة تعليمية حقيقية متصلة بقاعدة البيانات', 'Real Database-Driven Learning Platform'),
  ('hero.cta_primary', 'home', 'button', 'استكشف الدورات', 'Explore Courses'),
  ('hero.cta_secondary', 'home', 'button', 'إنشاء حساب', 'Create Account'),
  ('faq.items_json', 'faq', 'paragraph',
   '{"items":[{"id":"faq-1","qAr":"كيف أبدأ التسجيل في المنصة؟","aAr":"يمكنك إنشاء حساب جديد مجاناً خلال ثوانٍ من صفحة التسجيل واختيار دورك كطالب أو معلم أو ولي أمر.","qEn":"How do I register on EDU LEARN?","aEn":"Create your account in seconds on the registration page and select your role as a student, teacher, or parent."},{"id":"faq-2","qAr":"هل المحتوى والدورات حقيقية؟","aAr":"نعم، جميع الدورات والدروس والمسارات تُدار وتُنشر مباشرة عبر قاعدة بيانات المنصة.","qEn":"Are courses and lessons real?","aEn":"Yes, every course, lesson, and learning path is managed and published directly through the platform database."}]}',
   '{"items":[{"id":"faq-1","qAr":"كيف أبدأ التسجيل في المنصة؟","aAr":"يمكنك إنشاء حساب جديد مجاناً خلال ثوانٍ من صفحة التسجيل واختيار دورك كطالب أو معلم أو ولي أمر.","qEn":"How do I register on EDU LEARN?","aEn":"Create your account in seconds on the registration page and select your role as a student, teacher, or parent."},{"id":"faq-2","qAr":"هل المحتوى والدورات حقيقية؟","aAr":"نعم، جميع الدورات والدروس والمسارات تُدار وتُنشر مباشرة عبر قاعدة بيانات المنصة.","qEn":"Are courses and lessons real?","aEn":"Yes, every course, lesson, and learning path is managed and published directly through the platform database."}]}')
on conflict (content_key) do nothing;

insert into public.learning_paths (slug, title_ar, title_en, description_ar, description_en, interest_tags, prerequisites_ar, prerequisites_en, milestones_json, is_published, sort_order)
values
  ('fullstack-web', 'مهندس تطوير الويب الشامل', 'Full-Stack Web Engineer',
   'مسار عملي متكامل من أساسيات الويب وبناء الواجهات حتى قواعد البيانات والنشر السحابي.',
   'Hands-on track from web fundamentals and UI engineering to databases and cloud deployment.',
   array['coding', 'web'],
   array['إلمام أساسي باستخدام الحاسوب'],
   array['Basic computer literacy'],
   '[{"id":"fs-1","titleAr":"أساسيات HTML و CSS و JavaScript","titleEn":"HTML, CSS & JavaScript Foundations","durationWeeks":3},{"id":"fs-2","titleAr":"تطوير الواجهات باستخدام React و TypeScript","titleEn":"Frontend Engineering with React & TypeScript","durationWeeks":4},{"id":"fs-3","titleAr":"الخوادم وقواعد البيانات والنشر على Vercel","titleEn":"Backend APIs, PostgreSQL & Cloud Deployment","durationWeeks":4}]'::jsonb,
   true, 1)
on conflict (slug) do nothing;

