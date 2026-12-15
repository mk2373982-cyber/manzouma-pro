'use strict';
// DICOM Modality Worklist (JSON), Orthanc MWL Tag builder, and HL7 v2.5 ORM^O01
// builders for one study. Pure functions: no database or request access.
const crypto = require('crypto');

const MWL_MODALITIES = ['CT', 'MRI', 'X-Ray', 'US'];
const DICOM_MODALITY_MAP = { 'X-Ray': 'CR', CT: 'CT', MRI: 'MR', US: 'US' };
const REVERSE_DICOM_MODALITY_MAP = { CR: 'X-Ray', DX: 'X-Ray', XA: 'X-Ray', CT: 'CT', MR: 'MRI', US: 'US' };

const ARABIC_NAME_DICT = {
  // Common Male Names (Egyptian & Arabic)
  'محمد': 'MOHAMED', 'محمّد': 'MOHAMED', 'احمد': 'AHMED', 'أحمد': 'AHMED',
  'محمود': 'MAHMOUD', 'علي': 'ALI', 'على': 'ALI', 'ابراهيم': 'IBRAHIM', 'إبراهيم': 'IBRAHIM',
  'حسن': 'HASSAN', 'حسين': 'HUSSEIN', 'مصطفى': 'MOSTAFA', 'مصطفي': 'MOSTAFA',
  'خالد': 'KHALED', 'طارق': 'TAREK', 'عمر': 'OMAR', 'عمرو': 'AMR',
  'يوسف': 'YOUSSEF', 'كريم': 'KARIM', 'السيد': 'ELSAYED', 'سيد': 'SAYED',
  'سعيد': 'SAEED', 'جمال': 'GAMAL', 'كمال': 'KAMAL', 'سمير': 'SAMIR',
  'شريف': 'SHERIF', 'هاني': 'HANY', 'هانى': 'HANY', 'وليد': 'WALID',
  'ياسر': 'YASSER', 'عادل': 'ADEL', 'ايمن': 'AYMAN', 'أيمن': 'AYMAN',
  'تامر': 'TAMER', 'رامي': 'RAMY', 'رامى': 'RAMY', 'هشام': 'HESHAM',
  'اشرف': 'ASHRAF', 'أشرف': 'ASHRAF', 'اسلام': 'ISLAM', 'إسلام': 'ISLAM',
  'اسامة': 'OSAMA', 'أسامة': 'OSAMA', 'اسامه': 'OSAMA', 'محسن': 'MOHSEN',
  'نبيل': 'NABIL', 'صلاح': 'SALAH', 'رضا': 'REDA', 'رمضان': 'RAMADAN',
  'شعبان': 'SHAABAN', 'رجب': 'RAGAB', 'سعد': 'SAAD', 'ماجد': 'MAGED',
  'مجدي': 'MAGDY', 'مجدى': 'MAGDY', 'فتحي': 'FATHY', 'فتحى': 'FATHY',
  'فوزي': 'FAWZY', 'فوزى': 'FAWZY', 'حمدي': 'HAMDY', 'حمدى': 'HAMDY',
  'صبري': 'SABRY', 'صبرى': 'SABRY', 'يسري': 'YOUSRY', 'يسرى': 'YOUSRY',
  'قدري': 'KADRY', 'قدرى': 'KADRY', 'ممدوح': 'MAMDOUH', 'منير': 'MOUNIR',
  'ناجي': 'NAGY', 'ناجى': 'NAGY', 'ناصر': 'NASSER', 'نصر': 'NASR',
  'منصور': 'MANSOUR', 'مسعد': 'MOSAAD', 'عاطف': 'ATEF', 'عصام': 'ESSAM',
  'عماد': 'EMAD', 'علاء': 'ALAA', 'بهاء': 'BAHAA', 'ضياء': 'DIAA',
  'حسام': 'HOSSAM', 'حازم': 'HAZEM', 'حاتم': 'HATEM', 'باسم': 'BASEM',
  'بسام': 'BASSAM', 'سامح': 'SAMEH', 'سامي': 'SAMY', 'سامى': 'SAMY',
  'سالم': 'SALEM', 'سليمان': 'SOLIMAN', 'سلمان': 'SALMAN', 'اسماعيل': 'ISMAIL', 'إسماعيل': 'ISMAIL',
  'يحيى': 'YEHIA', 'يحيي': 'YEHIA', 'زكريا': 'ZAKARIA', 'ايهاب': 'EHAB', 'إيهاب': 'EHAB',
  'امجد': 'AMGAD', 'أمجد': 'AMGAD', 'اكرم': 'AKRAM', 'أكرم': 'AKRAM',
  'انور': 'ANWAR', 'أنور': 'ANWAR', 'امير': 'AMIR', 'أمير': 'AMIR',
  'امين': 'AMIN', 'أمين': 'AMIN', 'اياد': 'EYAD', 'إياد': 'EYAD',
  'ادم': 'ADAM', 'آدم': 'ADAM', 'ادهم': 'ADHAM', 'أدهم': 'ADHAM',
  'انس': 'ANAS', 'أنس': 'ANAS', 'اسر': 'ASER', 'آسر': 'ASER',
  'بلال': 'BELAL', 'مازن': 'MAZEN', 'مروان': 'MARWAN', 'مصعب': 'MOSAB',
  'معاذ': 'MOAZ', 'مهند': 'MOHANNAD', 'مؤمن': 'MOAMEN', 'معتز': 'MOATAZ',
  'سيف': 'SEIF', 'زياد': 'ZIAD', 'مالك': 'MALEK',
  'حمزة': 'HAMZA', 'حمزه': 'HAMZA', 'عاصم': 'ASEM', 'عثمان': 'OTHMAN',
  'طاهر': 'TAHER', 'طه': 'TAHA', 'ياسين': 'YASSIN', 'يس': 'YASSIN',
  'داود': 'DAWOOD', 'داوود': 'DAWOOD', 'موسى': 'MOUSSA', 'موسي': 'MOUSSA',
  'عيسى': 'EISSA', 'عيسي': 'EISSA', 'يعقوب': 'YAKOUB', 'هارون': 'HAROUN',
  'صالح': 'SALEH', 'صبحي': 'SOBHY', 'صبحى': 'SOBHY', 'شوقي': 'SHAWKY', 'شوقى': 'SHAWKY',
  'شكري': 'SHOUKRY', 'شكرى': 'SHOUKRY', 'رشاد': 'RASHAD', 'رشدي': 'ROSHDY', 'رشدى': 'ROSHDY',
  'رفعت': 'REFAAT', 'رأفت': 'RAAFAT', 'رافت': 'RAAFAT', 'مدحت': 'MEDHAT',
  'طلعت': 'TALAAT', 'عزت': 'EZZAT', 'ثروت': 'THARWAT', 'صفوت': 'SAFWAT',
  'نشأت': 'NASHAAT', 'نشات': 'NASHAAT', 'بهجت': 'BAHGAT', 'جلال': 'GALAL',
  'جابر': 'GABER', 'جمعة': 'GOMAA', 'جمعه': 'GOMAA', 'خميس': 'KHAMIS',
  'ربيع': 'RABIE', 'فرج': 'FARAG', 'فريد': 'FARID', 'فؤاد': 'FOUAD',
  'فواد': 'FOUAD', 'مراد': 'MOURAD', 'مختار': 'MOKHTAR', 'محفوظ': 'MAHFOUZ',
  'مرسي': 'MORSY', 'مرسى': 'MORSY', 'مصري': 'MASRY', 'مصرى': 'MASRY',
  'بدوي': 'BADAWY', 'بدوى': 'BADAWY', 'بدر': 'BADR', 'بيومي': 'BAYOUMI', 'بيومى': 'BAYOUMI',
  'متولي': 'METWALLY', 'متولى': 'METWALLY', 'عوض': 'AWAD', 'عطية': 'ATTIA', 'عطيه': 'ATTIA',
  'عرفات': 'ARAFAT', 'عرابي': 'ORABY', 'عرابى': 'ORABY', 'شحاتة': 'SHEHATA', 'شحاته': 'SHEHATA',
  'شنودة': 'SHENOUDA', 'شنوده': 'SHENOUDA', 'جرجس': 'GIRGIS', 'مينا': 'MINA',
  'كيرلس': 'KYROLLOS', 'بيشوي': 'BISHY', 'بيشوى': 'BISHOY', 'بولا': 'BOLA',
  'ماركو': 'MARCO', 'جورج': 'GEORGE', 'مايكل': 'MICHAEL', 'بيتر': 'PETER',
  'توني': 'TONY', 'تونى': 'TONY', 'فادي': 'FADY', 'فادى': 'FADY',
  'هيثم': 'HAITHAM', 'وائل': 'WAEL', 'وايل': 'WAEL', 'معتصم': 'MOATASEM',
  'فارس': 'FARES', 'شادي': 'SHADY', 'شادى': 'SHADY', 'هادي': 'HADY', 'هادى': 'HADY',
  'ماهر': 'MAHER', 'زهير': 'ZOHAIR', 'عمير': 'OMAIR', 'لؤي': 'LOAY',
  'قصي': 'QUSAY', 'عدي': 'ODAY', 'تيم': 'TAIM', 'راشد': 'RASHED',
  'رافع': 'RAFEA', 'سراج': 'SERAG', 'عز': 'EZZ', 'غريب': 'GHARIB',
  'فضل': 'FADL', 'فهمي': 'FAHMY', 'فهمى': 'FAHMY', 'لطفي': 'LOTFY', 'لطفى': 'LOTFY',
  'معروف': 'MAAROUF', 'مصباح': 'MESBAH', 'نجيب': 'NAGUIB', 'وجيه': 'WAGIH',
  'وحيد': 'WAHID', 'وهيب': 'WAHIB', 'يونس': 'YOUNES',

  // Compound Names (Abdel-* & *-Eldin & Abou-*)
  'عبدالله': 'ABDALLAH', 'عبدالرحمن': 'ABDELRAHMAN', 'عبدالعزيز': 'ABDELAZIZ',
  'عبدالحميد': 'ABDELHAMID', 'عبدالمجيد': 'ABDELMAGID', 'عبدالناصر': 'ABDELNASSER',
  'عبدالسلام': 'ABDELSALAM', 'عبدالكريم': 'ABDELKARIM', 'عبدالفتاح': 'ABDELFATTAH',
  'عبدالمنعم': 'ABDELMONEIM', 'عبداللطيف': 'ABDELLATIF', 'عبدالوهاب': 'ABDELWAHAB',
  'عبدالعظيم': 'ABDELAZIM', 'عبدالرازق': 'ABDELRAZEK', 'عبدالرزاق': 'ABDELRAZZAK',
  'عبدالغني': 'ABDELGHANY', 'عبدالغنى': 'ABDELGHANY', 'عبدالغفار': 'ABDELGHAFFAR',
  'عبدالحليم': 'ABDELHALIM', 'عبدالحكيم': 'ABDELHAKIM', 'عبدالخالق': 'ABDELKHALEK',
  'عبدالرؤوف': 'ABDELRAOUF', 'عبدالستار': 'ABDELSATTAR', 'عبدالشكور': 'ABDELSHAKOUR',
  'عبدالصمد': 'ABDELSAMAD', 'عبدالعال': 'ABDELAAL',
  'عبدالقادر': 'ABDELKADER', 'عبدالمقصود': 'ABDELMAKSOUD', 'عبدالموجود': 'ABDELMAWGOUD',
  'عبدالمعطي': 'ABDELMOATY', 'عبدالمعطى': 'ABDELMOATY', 'عبدالنبي': 'ABDELNABY',
  'عبدالهادي': 'ABDELHADY', 'عبدالهادى': 'ABDELHADY', 'عبدالوارث': 'ABDELWARETH',
  'عبدالجواد': 'ABDELGAWAD', 'عبدالجليل': 'ABDELGALIL', 'عبدالباقي': 'ABDELBAKY',
  'عبدالباسط': 'ABDELBASET', 'عبدالتواب': 'ABDELTAWAB', 'عبدالجبار': 'ABDELGABBAR',
  'عبد': 'ABDEL', 'الرحمن': 'ELRAHMAN', 'الدين': 'ELDIN', 'الله': 'ALLAH',
  'ابوبكر': 'ABOUBAKR', 'أبوبكر': 'ABOUBAKR', 'ابواليزيد': 'ABOUELYAZID',
  'نورالدين': 'NOURELDIN', 'علاءالدين': 'ALAAELDIN', 'صلاحالدين': 'SALAHELDIN',
  'سيفالدين': 'SEIFELDIN', 'حسامالدين': 'HOSSAMELDIN', 'عمادالدين': 'EMADELDIN',
  'بهاءالدين': 'BAHAAELDIN', 'شمسالدين': 'SHAMSELDIN', 'محييالدين': 'MOHYELDIN',

  // Common Female Names (Egyptian & Arabic)
  'سارة': 'SARA', 'ساره': 'SARA', 'فاطمة': 'FATMA', 'فاطمه': 'FATMA',
  'مريم': 'MARIAM', 'ايه': 'AYA', 'آية': 'AYA', 'آيه': 'AYA', 'اية': 'AYA',
  'نور': 'NOUR', 'نورهان': 'NOURHAN', 'نوران': 'NOURAN', 'نورا': 'NORA', 'نورة': 'NORA',
  'منى': 'MONA', 'مني': 'MONA', 'هدى': 'HODA', 'هدي': 'HODA',
  'زينب': 'ZEINAB', 'مروة': 'MARWA', 'مروه': 'MARWA', 'اميرة': 'AMIRA', 'أميرة': 'AMIRA',
  'اميره': 'AMIRA', 'أميره': 'AMIRA', 'ايمان': 'EMAN', 'إيمان': 'EMAN',
  'حنان': 'HANAN', 'سلمى': 'SALMA', 'سلمي': 'SALMA', 'ياسمين': 'YASMINE',
  'دعاء': 'DOAA', 'شيماء': 'SHAIMAA', 'اسماء': 'ASMAA', 'أسماء': 'ASMAA',
  'رانيا': 'RANIA', 'نادية': 'NADIA', 'ناديه': 'NADIA', 'نهاد': 'NEHAD',
  'نهى': 'NOHA', 'نهي': 'NOHA', 'نهال': 'NEHAL', 'ندى': 'NADA', 'ندي': 'NADA',
  'هبة': 'HEBA', 'هبه': 'HEBA', 'هالة': 'HALA', 'هاله': 'HALA',
  'هند': 'HEND', 'هاجر': 'HAGER', 'حبيبة': 'HABIBA', 'حبيبه': 'HABIBA',
  'جنى': 'JANA', 'جني': 'JANA', 'جنة': 'JANNA', 'جنه': 'JANNA',
  'ملك': 'MALAK', 'ميار': 'MAYAR', 'مي': 'MAI', 'مى': 'MAI',
  'ميادة': 'MAYADA', 'مياده': 'MAYADA', 'منة': 'MENNA', 'منه': 'MENNA',
  'رحمة': 'RAHMA', 'رحمه': 'RAHMA', 'رغدة': 'RAGHDA', 'رغده': 'RAGHDA',
  'ريم': 'REEM', 'ريهام': 'REHAM', 'رنا': 'RANA', 'روان': 'RAWAN',
  'رضوى': 'RADWA', 'رضوي': 'RADWA', 'رشا': 'RASHA', 'رحاب': 'REHAB',
  'سحر': 'SAHAR', 'سمر': 'SAMAR', 'سماح': 'SAMAH', 'سهام': 'SEHAM',
  'سعاد': 'SOUAD', 'سميرة': 'SAMIRA', 'سميره': 'SAMIRA', 'سمية': 'SOMAYA', 'سميه': 'SOMAYA',
  'سلوى': 'SALWA', 'سلوي': 'SALWA', 'سهير': 'SOHAIR', 'سناء': 'SANAA',
  'صفاء': 'SAFAA', 'صباح': 'SABAH', 'عزة': 'AZZA', 'عزه': 'AZZA',
  'علا': 'OLA', 'عبير': 'ABEER', 'عفاف': 'AFAF', 'عائشة': 'AISHA', 'عائشه': 'AISHA',
  'غادة': 'GHADA', 'غاده': 'GHADA', 'فريدة': 'FARIDA', 'فريده': 'FARIDA',
  'فرح': 'FARAH', 'فرحة': 'FARHA', 'فرحه': 'FARHA', 'فيروز': 'FAIROUZ',
  'كريمة': 'KARIMA', 'كريمه': 'KARIMA', 'كوثر': 'KAWTHAR', 'ليلى': 'LAILA', 'ليلي': 'LAILA',
  'لمياء': 'LAMIAA', 'لبنى': 'LOBNA', 'لبني': 'LOBNA', 'ماجدة': 'MAGDA', 'ماجده': 'MAGDA',
  'مها': 'MAHA', 'ميرفت': 'MERVAT', 'منال': 'MANAL', 'نجلاء': 'NAGLAA',
  'نجوى': 'NAGWA', 'نجوي': 'NAGWA', 'نسرين': 'NESREEN', 'نيفين': 'NEVEEN',
  'نرمين': 'NERMEEN', 'نانسي': 'NANCY', 'نانسى': 'NANCY', 'نسمة': 'NESMA', 'نسمه': 'NESMA',
  'وفاء': 'WAFAA', 'ولاء': 'WALAA', 'وداد': 'WEDAD', 'يسرا': 'YOUSRA',
  'يارا': 'YARA', 'دينا': 'DINA', 'داليا': 'DALIA', 'سوزان': 'SUZAN',
  'شيرين': 'SHERINE', 'شروق': 'SHOROUK', 'شهد': 'SHAHD', 'خلود': 'KHOLOUD',
  'خديجة': 'KHADIGA', 'خديجه': 'KHADIGA', 'رقية': 'ROKAYA', 'رقيه': 'ROKAYA',
  'تسنيم': 'TASNEEM', 'تقوى': 'TAKWA', 'تقى': 'TOKA', 'تقي': 'TOKA',
  'بسملة': 'BASMALA', 'بسمله': 'BASMALA', 'بسنت': 'BASANT', 'بوسي': 'BOUSSY', 'بوسى': 'BOUSSY',
  'الاء': 'ALAA', 'آلاء': 'ALAA', 'اسراء': 'ESRAA', 'إسراء': 'ESRAA',
  'امنية': 'OMNIA', 'أمنية': 'OMNIA', 'امنيه': 'OMNIA', 'أمنيه': 'OMNIA',
  'اماني': 'AMANY', 'أماني': 'AMANY', 'امانى': 'AMANY', 'أمانى': 'AMANY',
  'امل': 'AMAL', 'أمل': 'AMAL', 'امال': 'AMAL', 'آمال': 'AMAL',
  'انتصار': 'ENTESAR', 'ابتسام': 'EBTESAM', 'انجي': 'ENGY', 'إنجي': 'ENGY', 'انجى': 'ENGY',
  'حسناء': 'HASNAA', 'حفصة': 'HAFSA', 'حورية': 'HOURIA', 'جميلة': 'GAMILA',
  'كريستين': 'CHRISTINE', 'مارينا': 'MARINA', 'ماريان': 'MARIAN', 'ماري': 'MARY',
  'نوره': 'NORA', 'زهرة': 'ZAHRA', 'زهره': 'ZAHRA', 'صفية': 'SAFIA', 'صفيه': 'SAFIA',

  // Common Egyptian Family Names
  'المصري': 'ELMASRY', 'المصرى': 'ELMASRY', 'الشناوي': 'ELSHENAWY', 'الشناوى': 'ELSHENAWY',
  'الشرقاوي': 'ELSHARKAWY', 'الشرقاوى': 'ELSHARKAWY', 'الغربي': 'ELGHARBY',
  'المنشاوي': 'ELMENSHAWY', 'المنشاوى': 'ELMENSHAWY', 'الطنطاوي': 'ELTANTAWY', 'الطنطاوى': 'ELTANTAWY',
  'المنصور': 'ELMANSOUR', 'الشريف': 'ELSHERIF', 'الحسيني': 'ELHOSSEINY', 'الحسينى': 'ELHOSSEINY',
  'العربي': 'ELARABY', 'العربى': 'ELARABY', 'الجندي': 'ELGENDY', 'الجندى': 'ELGENDY',
  'النجار': 'ELNAGGAR', 'الحداد': 'ELHADDAD', 'الصباغ': 'ELSABBAGH',
  'الشيخ': 'ELSHEIKH', 'القاضي': 'ELKADY', 'القاضى': 'ELKADY',
  'المغربي': 'ELMAGHRABY', 'المغربى': 'ELMAGHRABY', 'البحيري': 'ELBEHEIRY', 'البحيرى': 'ELBEHEIRY',
  'الصعيدي': 'ELSAEEDY', 'الصعيدى': 'ELSAEEDY', 'الاسكندراني': 'ELESKANDARANY',
  'الشافعي': 'ELSHAFEI', 'الشافعى': 'ELSHAFEI', 'المالكي': 'ELMALKY', 'الحنبلي': 'ELHANBALY',
  'الدسوقي': 'ELDESOUKY', 'الدسوقى': 'ELDESOUKY', 'البدوي': 'ELBADAWY', 'البدوى': 'ELBADAWY',
  'الغمراوي': 'ELGHAMRAWY', 'الفيومي': 'ELFAYOUMY', 'المنوفي': 'ELMENOUFY',
  'الدمياطي': 'ELDOMIATY', 'السوهاجي': 'ELSOHAGY', 'الاسيوطي': 'ELASSIUTY',
  'الشاذلي': 'ELSHAZLY', 'الشاذلى': 'ELSHAZLY', 'الغزالي': 'ELGHAZALY', 'الغزالى': 'ELGHAZALY',
  'الحلواني': 'ELHALAWANY', 'الحلوانى': 'ELHALAWANY', 'العطار': 'ELATTAR',
  'السمان': 'ELSAMMAN', 'الجزار': 'ELGAZZAR', 'الفقي': 'ELFEKY', 'الفقى': 'ELFEKY',
  'الخولي': 'ELKHOLY', 'الخولى': 'ELKHOLY', 'الزيات': 'ELZAYAT', 'البنا': 'ELBANNA',
  'السقا': 'ELSAKKA', 'الطيب': 'ELTAYEB', 'الكاشف': 'ELKASHEF', 'الشهاوي': 'ELSHAHAWY'
};

const ARABIC_CHAR_MAP = {
  'ا': 'A', 'أ': 'A', 'إ': 'E', 'آ': 'A', 'ٱ': 'A',
  'ب': 'B', 'ت': 'T', 'ث': 'TH', 'ج': 'G', 'ح': 'H',
  'خ': 'KH', 'د': 'D', 'ذ': 'Z', 'ر': 'R', 'ز': 'Z',
  'س': 'S', 'ش': 'SH', 'ص': 'S', 'ض': 'D', 'ط': 'T',
  'ظ': 'Z', 'ع': 'A', 'غ': 'GH', 'ف': 'F', 'ق': 'K',
  'ك': 'K', 'ل': 'L', 'م': 'M', 'ن': 'N', 'ه': 'H',
  'ة': 'A', 'و': 'W', 'ؤ': 'O', 'ي': 'Y', 'ى': 'A',
  'ئ': 'E', 'ء': ''
};

function normalizeArabicToken(word) {
  return String(word || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').trim();
}

function mergeArabicCompoundTokens(tokens) {
  const merged = [];
  for (let i = 0; i < tokens.length; i++) {
    const cur = normalizeArabicToken(tokens[i]);
    const next = i + 1 < tokens.length ? normalizeArabicToken(tokens[i + 1]) : '';
    if (!cur) continue;
    if ((cur === 'عبد' || cur === 'ابو' || cur === 'أبو') && next) {
      merged.push(cur + next);
      i += 1;
      continue;
    }
    if (next === 'الدين' && cur.length >= 2) {
      merged.push(cur + next);
      i += 1;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

function transliterateArabicWord(word, overridesMap = null) {
  const cleaned = normalizeArabicToken(word);
  if (!cleaned) return '';
  if (overridesMap && Object.hasOwn(overridesMap, cleaned)) {
    return String(overridesMap[cleaned]).trim().toUpperCase();
  }
  if (!/[\u0600-\u06FF]/.test(cleaned)) {
    return cleaned.replace(/[^A-Za-z0-9._-]/g, '').toUpperCase();
  }
  if (ARABIC_NAME_DICT[cleaned]) return ARABIC_NAME_DICT[cleaned];
  if (cleaned.startsWith('عبد') && cleaned.length > 4) {
    const rest = cleaned.slice(3);
    if (rest === 'الله') return 'ABDALLAH';
    const restTrans = ARABIC_NAME_DICT[rest] || transliterateArabicWord(rest, overridesMap);
    return `ABDEL${restTrans.replace(/^EL/, '')}`;
  }
  let out = '';
  let start = 0;
  if (cleaned.startsWith('ال') && cleaned.length > 3) {
    out += 'EL';
    start = 2;
  }
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (Object.hasOwn(ARABIC_CHAR_MAP, ch)) out += ARABIC_CHAR_MAP[ch];
    else if (/[A-Za-z0-9]/.test(ch)) out += ch.toUpperCase();
  }
  return out;
}

function transliterateArabicToLatin(value, overridesMap = null) {
  const raw = String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  if (!raw) return '';
  if (!/[\u0600-\u06FF]/.test(raw)) {
    return raw.replace(/\s+/g, ' ');
  }
  const merged = mergeArabicCompoundTokens(raw.split(/\s+/));
  return merged
    .map((w) => transliterateArabicWord(w, overridesMap))
    .filter(Boolean)
    .join(' ');
}

function toTitleCaseWord(word) {
  const w = String(word || '').trim();
  if (!w) return '';
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

function formatDisplayEnglishName(fullName, overridesMap = null) {
  const latin = transliterateArabicToLatin(fullName, overridesMap);
  if (!latin) return '';
  return latin
    .split(/\s+/)
    .filter(Boolean)
    .map(toTitleCaseWord)
    .join(' ')
    .slice(0, 120);
}

// Formats a patient name into standard DICOM PN "FAMILY^GIVEN" in ASCII/Latin.
// Preserves English names (converting "First Middle Last" -> "LAST^FIRST MIDDLE",
// or preserving existing "FAMILY^GIVEN" if already formatted).
function formatDicomPatientName(fullName, overridesMap = null) {
  const raw = String(fullName ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  if (!raw) return 'UNKNOWN';
  if (!/[\u0600-\u06FF]/.test(raw) && raw.includes('^')) {
    return raw.replace(/\s+/g, ' ').toUpperCase();
  }
  const latin = transliterateArabicToLatin(raw, overridesMap);
  const parts = latin.split(/\s+/).filter(Boolean).map((p) => p.toUpperCase());
  if (parts.length === 0) return 'UNKNOWN';
  if (parts.length === 1) return parts[0];
  const family = parts[parts.length - 1];
  const given = parts.slice(0, -1).join(' ');
  return `${family}^${given}`.slice(0, 64);
}

function estimateDicomBirthDate(study, referenceDate = new Date()) {
  if (study && study.birth_date) {
    const clean = String(study.birth_date).replace(/\D/g, '');
    if (clean.length === 8) return clean;
  }
  const ageNum = Number(study && study.age);
  if (Number.isFinite(ageNum) && ageNum >= 0 && ageNum <= 150) {
    const birthYear = Math.max(1900, referenceDate.getFullYear() - Math.floor(ageNum));
    return `${birthYear}0101`;
  }
  return '';
}

function mapDicomModalityToApp(dicomModality) {
  const key = String(dicomModality || '').trim().toUpperCase();
  return REVERSE_DICOM_MODALITY_MAP[key] || (MWL_MODALITIES.includes(dicomModality) ? dicomModality : '');
}

// ─── Pure-Node DICOM Part 10 Binary Worklist (.wl) Encoder ──────────────────
// Encodes Explicit VR Little Endian (1.2.840.10008.1.2.1) with 128-byte
// preamble + "DICM" magic and all mandatory Modality Worklist C-FIND tags.
function encodeDicomElement(group, element, vr, rawValue) {
  const tagBuf = Buffer.alloc(4);
  tagBuf.writeUInt16LE(group, 0);
  tagBuf.writeUInt16LE(element, 2);

  let valBuf;
  if (Buffer.isBuffer(rawValue)) {
    valBuf = rawValue;
  } else if (vr === 'UL') {
    valBuf = Buffer.alloc(4);
    valBuf.writeUInt32LE(Number(rawValue) >>> 0, 0);
  } else {
    const text = String(rawValue ?? '');
    valBuf = Buffer.from(text, 'latin1');
  }

  // DICOM requires even-length values: pad with 0x00 for UI/OB/UN, 0x20 for text VRs
  if (valBuf.length % 2 === 1) {
    const padByte = (vr === 'UI' || vr === 'OB' || vr === 'OW' || vr === 'UN') ? 0x00 : 0x20;
    valBuf = Buffer.concat([valBuf, Buffer.from([padByte])]);
  }

  const vrBuf = Buffer.from(vr, 'ascii');
  const longVrs = new Set(['OB', 'OD', 'OF', 'OL', 'OW', 'SQ', 'UC', 'UN', 'UR', 'UT']);
  if (longVrs.has(vr)) {
    const lenBuf = Buffer.alloc(6);
    lenBuf.writeUInt16LE(0, 0); // reserved 2 bytes
    lenBuf.writeUInt32LE(valBuf.length, 2);
    return Buffer.concat([tagBuf, vrBuf, lenBuf, valBuf]);
  }
  const lenBuf = Buffer.alloc(2);
  lenBuf.writeUInt16LE(valBuf.length, 0);
  return Buffer.concat([tagBuf, vrBuf, lenBuf, valBuf]);
}

function encodeDicomSequence(group, element, itemsBuffers) {
  const itemParts = itemsBuffers.map((itemData) => {
    const hdr = Buffer.alloc(8);
    hdr.writeUInt16LE(0xFFFE, 0);
    hdr.writeUInt16LE(0xE000, 2);
    hdr.writeUInt32LE(itemData.length, 4);
    return Buffer.concat([hdr, itemData]);
  });
  const seqPayload = Buffer.concat(itemParts);
  return encodeDicomElement(group, element, 'SQ', seqPayload);
}

function buildDicomWorklistBinary(study, settings = {}) {
  const validDate = parseSqliteUtc(study.created_at) || new Date();
  const dicomDate = formatDicomDate(validDate);
  const dicomTime = formatDicomTime(validDate);
  const dicomModality = DICOM_MODALITY_MAP[study.modality] || 'OT';
  const dicomSex = study.gender === 'أنثى' || String(study.gender || '').toLowerCase() === 'female'
    ? 'F'
    : (study.gender === 'ذكر' || String(study.gender || '').toLowerCase() === 'male' ? 'M' : 'O');
  const birthDate = estimateDicomBirthDate(study, validDate);
  const studyInstanceUid = studyInstanceUidFor(study);
  const preferredName = String(study.english_name || '').trim() || study.full_name;
  const patientNamePn = formatDicomPatientName(preferredName);
  const referringDoc = transliterateArabicToLatin(study.referring_doctor || '').toUpperCase().slice(0, 64);
  const studyDesc = transliterateArabicToLatin(study.study_name || study.modality || 'RADIOLOGY EXAM').slice(0, 64);
  const institution = transliterateArabicToLatin(settings.center_name_en || settings.center_name_ar || 'RADIOLOGY CENTER').slice(0, 64);
  const accession = dicomText(study.accession_number || `STUDY_${study.id}`).slice(0, 16);
  const patientId = dicomText(study.patient_code || study.patient_id || '').slice(0, 64);

  // 1. Preamble (128 zero bytes) + "DICM"
  const preamble = Buffer.alloc(128, 0);
  const magic = Buffer.from('DICM', 'ascii');

  // 2. Group 0002 File Meta Information (Explicit VR Little Endian)
  const metaBody = Buffer.concat([
    encodeDicomElement(0x0002, 0x0001, 'OB', Buffer.from([0x00, 0x01])),
    encodeDicomElement(0x0002, 0x0002, 'UI', '1.2.840.10008.5.1.4.31'),
    encodeDicomElement(0x0002, 0x0003, 'UI', studyInstanceUid),
    encodeDicomElement(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1'),
    encodeDicomElement(0x0002, 0x0012, 'UI', '2.25.1984202601')
  ]);
  const metaGroupLen = encodeDicomElement(0x0002, 0x0000, 'UL', metaBody.length);

  // 3. Scheduled Procedure Step Sequence (0040,0100) Item (ascending tag order)
  const spsItem = Buffer.concat([
    encodeDicomElement(0x0008, 0x0060, 'CS', dicomModality),
    encodeDicomElement(0x0040, 0x0001, 'AE', `${dicomModality}_AET`),
    encodeDicomElement(0x0040, 0x0002, 'DA', dicomDate),
    encodeDicomElement(0x0040, 0x0003, 'TM', dicomTime),
    encodeDicomElement(0x0040, 0x0007, 'LO', studyDesc),
    encodeDicomElement(0x0040, 0x0009, 'SH', `SPS-${study.id}`),
    encodeDicomElement(0x0040, 0x0020, 'CS', study.status === 'completed' ? 'COMPLETED' : 'SCHEDULED')
  ]);

  // 4. Main Dataset (strictly ascending tag order)
  const datasetParts = [
    encodeDicomElement(0x0008, 0x0005, 'CS', 'ISO_IR 100'),
    encodeDicomElement(0x0008, 0x0050, 'SH', accession),
    encodeDicomElement(0x0008, 0x0060, 'CS', dicomModality),
    encodeDicomElement(0x0008, 0x0080, 'LO', institution),
    encodeDicomElement(0x0008, 0x0090, 'PN', referringDoc),
    encodeDicomElement(0x0010, 0x0010, 'PN', patientNamePn),
    encodeDicomElement(0x0010, 0x0020, 'LO', patientId),
    encodeDicomElement(0x0010, 0x0030, 'DA', birthDate),
    encodeDicomElement(0x0010, 0x0040, 'CS', dicomSex),
    encodeDicomElement(0x0020, 0x000D, 'UI', studyInstanceUid),
    encodeDicomElement(0x0032, 0x1060, 'LO', studyDesc),
    encodeDicomElement(0x0040, 0x1001, 'SH', `PROC-${study.id}`),
    encodeDicomSequence(0x0040, 0x0100, [spsItem])
  ];
  // Keep (0040,0100) before (0040,1001) for strict ascending DICOM tag order!
  const orderedDataset = [
    ...datasetParts.slice(0, 11),
    datasetParts[12], // (0040,0100)
    datasetParts[11]  // (0040,1001)
  ];

  return Buffer.concat([preamble, magic, metaGroupLen, metaBody, ...orderedDataset]);
}

function isValidDicomUid(uid) {
  if (typeof uid !== 'string') return false;
  const trimmed = uid.trim();
  return trimmed.length >= 3 && trimmed.length <= 64 && /^[0-9]+(?:\.[0-9]+)+$/.test(trimmed);
}

function formatDicomDate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function formatDicomTime(dateObj) {
  const hh = String(dateObj.getHours()).padStart(2, '0');
  const mm = String(dateObj.getMinutes()).padStart(2, '0');
  const ss = String(dateObj.getSeconds()).padStart(2, '0');
  return `${hh}${mm}${ss}`;
}

// SQLite CURRENT_TIMESTAMP values ("YYYY-MM-DD HH:MM:SS") are UTC. Parse them
// as UTC; DICOM DA/TM and HL7 timestamps are then emitted in server-local time.
function parseSqliteUtc(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const text = value.trim();
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text) ? text.replace(' ', 'T') : `${text.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

// HL7 v2 escape sequences for the standard delimiters (MSH-2 "^~\\&" plus "|").
// Control characters (CR/LF in particular) would start a new segment, so they
// are collapsed to spaces before escaping.
function hl7Escape(value) {
  return String(value ?? '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\\/g, '\\E\\')
    .replace(/\|/g, '\\F\\')
    .replace(/\^/g, '\\S\\')
    .replace(/~/g, '\\R\\')
    .replace(/&/g, '\\T\\');
}

// DICOM PN/LO values: "^" separates PN components and control characters are invalid.
function dicomText(value) {
  return String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\^/g, ' ');
}

// Deterministic UUID-derived UID (ISO/IEC 9834-8 "2.25" arc) so the center
// does not need to own an OID root and re-exports keep the same Study UID.
// If the modality/PACS already linked an explicit StudyInstanceUID, honor it.
function studyInstanceUidFor(study) {
  if (study && isValidDicomUid(study.study_instance_uid)) {
    return study.study_instance_uid.trim();
  }
  const bytes = crypto.createHash('sha256').update(`ris-study-uid:${study.id}:${study.accession_number || ''}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80; // UUID version 8 (custom, name-based)
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  return `2.25.${BigInt(`0x${bytes.toString('hex')}`).toString(10)}`;
}

// Builds standard Orthanc DICOM tags dictionary for creating a Modality Worklist
// item (via Orthanc /worklists/create or /tools/create-dicom + .wl file).
function buildOrthancWorklistTags(study, settings = {}) {
  const validDate = parseSqliteUtc(study.created_at) || new Date();
  const dicomDate = formatDicomDate(validDate);
  const dicomTime = formatDicomTime(validDate);
  const dicomModality = DICOM_MODALITY_MAP[study.modality] || 'OT';
  const dicomSex = study.gender === 'أنثى' ? 'F' : study.gender === 'ذكر' ? 'M' : 'O';
  const ageNumber = Number(study.age);
  const dicomAge = Number.isInteger(ageNumber) && ageNumber > 0 && ageNumber < 1000
    ? `${String(ageNumber).padStart(3, '0')}Y`
    : '';
  const studyInstanceUid = studyInstanceUidFor(study);
  const preferredName = String(study.english_name || '').trim() || study.full_name;
  const safeName = formatDicomPatientName(preferredName);
  const safeDoc = transliterateArabicToLatin(study.referring_doctor || '').toUpperCase();
  const studyName = transliterateArabicToLatin(study.study_name || study.modality || '');
  const institution = transliterateArabicToLatin(settings.center_name_en || settings.center_name_ar || 'RADIOLOGY CENTER');
  const birthDate = estimateDicomBirthDate(study, validDate);

  const tags = {
    SpecificCharacterSet: 'ISO_IR 100',
    InstitutionName: institution,
    AccessionNumber: dicomText(study.accession_number),
    Modality: dicomModality,
    ReferringPhysicianName: safeDoc,
    PatientName: safeName,
    PatientID: dicomText(study.patient_code || study.patient_id),
    PatientBirthDate: birthDate,
    PatientSex: dicomSex,
    StudyInstanceUID: studyInstanceUid,
    RequestedProcedureID: `PROC-${study.id}`,
    RequestedProcedureDescription: studyName,
    ScheduledProcedureStepSequence: [
      {
        Modality: dicomModality,
        ScheduledStationAETitle: `${dicomModality}_AET`,
        ScheduledProcedureStepStartDate: dicomDate,
        ScheduledProcedureStepStartTime: dicomTime,
        ScheduledProcedureStepDescription: studyName,
        ScheduledProcedureStepID: `SPS-${study.id}`,
        ScheduledProcedureStepStatus: study.status === 'completed' ? 'COMPLETED' : 'SCHEDULED'
      }
    ]
  };
  if (dicomAge) {
    tags.PatientAge = dicomAge;
  }
  return {
    studyInstanceUid,
    dicomModality,
    tags
  };
}

function buildDicomAndHl7Item(study) {
  const validDate = parseSqliteUtc(study.created_at) || new Date();
  const dicomDate = formatDicomDate(validDate);
  const dicomTime = formatDicomTime(validDate);
  const hl7Timestamp = `${dicomDate}${dicomTime}`;
  const dicomModality = DICOM_MODALITY_MAP[study.modality] || 'OT';
  const dicomSex = study.gender === 'أنثى' ? 'F' : study.gender === 'ذكر' ? 'M' : 'O';
  const ageNumber = Number(study.age);
  const dicomAge = Number.isInteger(ageNumber) && ageNumber > 0 && ageNumber < 1000 ? `${String(ageNumber).padStart(3, '0')}Y` : '';
  const studyInstanceUid = studyInstanceUidFor(study);
  const safeName = dicomText(study.full_name);
  const safeDoc = dicomText(study.referring_doctor);
  const studyName = dicomText(study.study_name);
  const h = hl7Escape;

  const hl7Lines = [
    `MSH|^~\\&|RIS_LOCAL|RADIOLOGY_CENTER|MODALITY_MWL|${dicomModality}_STATION|${hl7Timestamp}||ORM^O01|MSG${study.id}|P|2.5`,
    `PID|1||${h(study.patient_code)}^^^RAD_CENTER||${h(study.full_name)}||${dicomAge}|${dicomSex}|||||${h(study.phone)}`,
    `PV1|1|O||||||${h(study.referring_doctor)}`,
    `ORC|NW|${h(study.accession_number)}|${h(study.accession_number)}||SC||||${hl7Timestamp}|||${h(study.referring_doctor)}`,
    `OBR|1|${h(study.accession_number)}|${h(study.accession_number)}|${dicomModality}^${h(study.study_name)}|||${hl7Timestamp}|||||||||${h(study.referring_doctor)}||||||||${dicomModality}`
  ];

  return {
    study_id: study.id,
    accession_number: study.accession_number,
    patient_code: study.patient_code,
    study_instance_uid: studyInstanceUid,
    pacs_status: study.pacs_status || 'none',
    status: study.status,
    dicom_mwl: {
      '00080005': { vr: 'CS', Value: ['ISO_IR 192'] },
      '00080050': { vr: 'SH', Value: [study.accession_number] },
      '00080060': { vr: 'CS', Value: [dicomModality] },
      '00080090': { vr: 'PN', Value: [{ Alphabetic: safeDoc }] },
      '00100010': { vr: 'PN', Value: [{ Alphabetic: safeName }] },
      '00100020': { vr: 'LO', Value: [study.patient_code] },
      '00100040': { vr: 'CS', Value: [dicomSex] },
      '00101010': { vr: 'AS', Value: dicomAge ? [dicomAge] : [] },
      '0020000D': { vr: 'UI', Value: [studyInstanceUid] },
      '00321060': { vr: 'LO', Value: [studyName] },
      '00400100': {
        vr: 'SQ',
        Value: [
          {
            '00080060': { vr: 'CS', Value: [dicomModality] },
            '00400001': { vr: 'AE', Value: [`${dicomModality}_AET`] },
            '00400002': { vr: 'DA', Value: [dicomDate] },
            '00400003': { vr: 'TM', Value: [dicomTime] },
            '00400007': { vr: 'LO', Value: [studyName] },
            '00400009': { vr: 'SH', Value: [`SPS-${study.id}`] },
            '00400020': { vr: 'CS', Value: [study.status === 'completed' ? 'COMPLETED' : 'SCHEDULED'] }
          }
        ]
      }
    },
    hl7_orm_o01: hl7Lines.join('\r\n')
  };
}

module.exports = {
  MWL_MODALITIES,
  DICOM_MODALITY_MAP,
  REVERSE_DICOM_MODALITY_MAP,
  isValidDicomUid,
  formatDicomDate,
  formatDicomTime,
  parseSqliteUtc,
  hl7Escape,
  dicomText,
  transliterateArabicToLatin,
  formatDisplayEnglishName,
  formatDicomPatientName,
  mergeArabicCompoundTokens,
  normalizeArabicToken,
  transliterateArabicWord,
  estimateDicomBirthDate,
  mapDicomModalityToApp,
  buildDicomWorklistBinary,
  studyInstanceUidFor,
  buildOrthancWorklistTags,
  buildDicomAndHl7Item
};
