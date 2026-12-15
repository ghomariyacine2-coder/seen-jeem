/* Answer checker cases: spelling variants, typos, Latin script, numbers. */
const { checkAnswer } = require('../server/answers.js');
const qs = require('../data/questions.json');
const find = (a) => qs.find((q) => q.answer.startsWith(a));
const cases = [
  ['قسنطينة', 'قسنطينة', 'exact'], ['قسنطينة', 'قسنطينه', 'exact'], ['قسنطينة', 'مدينة قسنطينة', 'exact'],
  ['قسنطينة', 'constantine', 'exact'], ['قسنطينة', 'constantin', 'close'], ['قسنطينة', 'قسطنينة', 'close'],
  ['قسنطينة', 'وهران', 'wrong'], ['قسنطينة', 'عنابة', 'wrong'], ['قسنطينة', '', 'wrong'],
  ['58 ولاية', '58', 'exact'], ['58 ولاية', '٥٨', 'exact'], ['58 ولاية', '58 ولايه', 'exact'], ['58 ولاية', '48', 'wrong'], ['58 ولاية', '48 او 58', 'wrong'],
  ['1 نوفمبر 1954', 'اول نوفمبر 1954', 'exact'], ['1 نوفمبر 1954', '1954', 'exact'], ['1 نوفمبر 1954', '1 نوفمبر 1955', 'wrong'], ['1 نوفمبر 1954', '1955', 'wrong'],
  ['الأمير عبد القادر', 'الامير عبدالقادر', 'exact'], ['الأمير عبد القادر', 'عبد القادر', 'exact'], ['الأمير عبد القادر', 'abdelkader', 'exact'], ['الأمير عبد القادر', 'احمد باي', 'wrong'],
  ['ليستر سيتي', 'ليستر', 'exact'], ['ليستر سيتي', 'leicester', 'exact'], ['ليستر سيتي', 'leicster', 'close'], ['ليستر سيتي', 'مانشستر سيتي', 'wrong'],
  ['ألمانيا الغربية', 'المانيا', 'exact'], ['ألمانيا الغربية', 'النمسا', 'wrong'],
  ['الشخشوخة', 'شخشوخة', 'exact'], ['الشخشوخة', 'chakhchouka', 'close'], ['الشخشوخة', 'رشتة', 'wrong'],
  ['كثيراً', 'كثيرا', 'exact'], ['كثيراً', 'بزاف', 'wrong'], ['كثيراً', 'قليلا', 'wrong'],
  ['الآن', 'الان', 'exact'], ['الآن', 'now', 'exact'], ['كم', 'كم', 'exact'], ['كم', 'كيف', 'wrong'],
  ['المشتري', 'المشترى', 'exact'], ['المشتري', 'زحل', 'wrong'], ['H₂O', 'h2o', 'exact'], ['H₂O', 'H2O2', 'wrong'],
  ['206 عظمة', '206', 'exact'], ['206 عظمة', '208', 'wrong'],
  ['حوالي 300 ألف', '300000', 'exact'], ['حوالي 300 ألف', '300 000 كم/ث', 'exact'], ['حوالي 300 ألف', '300 الف كم في الثانية', 'exact'],
  ['قسماً', 'قسما', 'exact'], ['قسماً', 'kassaman', 'exact'], ['قسماً', 'من جبالنا', 'wrong'],
  ['الشاب خالد', 'خالد', 'exact'], ['الشاب خالد', 'الشاب مامي', 'wrong'], ['الشاب خالد', 'cheb khaled', 'exact'],
  ['بغداد بونجاح', 'بونجاح', 'exact'], ['بغداد بونجاح', 'محرز', 'wrong'],
];
let fail = 0;
for (const [ans, guess, want] of cases) {
  const q = find(ans); if (!q) { console.log('NO Q', ans); fail++; continue; }
  const got = checkAnswer(guess, q);
  if (got !== want) { fail++; console.log(`✗ [${ans}] "${guess}" → ${got}, expected ${want}`); }
}
console.log(`Answer checker: ${cases.length - fail}/${cases.length} cases ok`);
if (fail) process.exit(1);
