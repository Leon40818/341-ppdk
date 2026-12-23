import type { PauseGateCopy } from '../../components/PauseStopGate';
import { defaultPauseGateCopy } from '../../components/PauseStopGate';
import type { StageCopy, SupportsCopy } from './LearningStage';
import { defaultStageCopy, defaultSupportsCopy } from './LearningStage';

export type LearnerLocale = 'en' | 'ms';

export function resolveLearnerLocale(locale?: string): LearnerLocale {
  return locale === 'ms' ? 'ms' : 'en';
}

export function resolveBundleLocale(
  bundle?: { settings?: { language?: string }; activities?: { locale?: string }[] },
  fallbackLocale?: string,
): LearnerLocale {
  const configured = bundle?.settings?.language;
  if (configured === 'ms') return 'ms';
  if (configured === 'en') return 'en';
  if (fallbackLocale === 'ms') return 'ms';
  if (
    bundle?.activities &&
    bundle.activities.length > 0 &&
    bundle.activities.every((activity) => activity.locale === 'ms')
  )
    return 'ms';
  return 'en';
}

export type LearnerCopy = {
  lang?: 'ms';
  stage: StageCopy;
  supports: SupportsCopy;
  pause: PauseGateCopy;
  sound: { label: string; on: string; off: string; mutedNotice: string };
  attempt: {
    questionProgress: (current: number, total: number) => string;
    tryAgain: string;
    helpShowedOrder: string;
    continueLabel: string;
    finishActivity: string;
    skipQuestion: string;
    saved: string;
    saving: string;
    notSavedYet: string;
    retrySave: string;
    saveErrorBody: string;
    soundUnavailable: string;
    askTeacherFailed: string;
    askTeacherRetrySuffix: string;
    adultCanHelp: string;
    adultCanHelpBody: string;
    checkPicturesAgain: string;
    offlineNote: string;
    openingActivity: string;
    activityUnavailable: string;
    askAdultHeading: string;
  };
  plan: {
    heading: string;
    opening: string;
    tryAgain: string;
    savedUnavailable: string;
    savedUnavailableBody: string;
    waiting: string;
    upNext: string;
    questionProgress: (current: number, total: number) => string;
    questionCount: (total: number) => string;
    resumeActivity: string;
    startActivity: string;
    allEnded: string;
    teacherNext: string;
    orderAria: string;
    later: string;
    inProgress: string;
    endedEarly: string;
    finished: string;
    askTeacher: string;
    askTeacherToFinish: string;
    askTeacherOnlineNote: string;
  };
  result: {
    opening: string;
    askAdultHeading: string;
    completed: string;
    finishedWithSkips: string;
    stopped: string;
    takeBreak: string;
    takeBreakBody: string;
    continueLabel: string;
    askTeacher: string;
    askTeacherToFinish: string;
    breakLabel: string;
    nextActivity: string;
    nextLabel: (title: string) => string;
    questionCount: (total: number) => string;
    skippedCount: (count: number) => string;
    endedEarlyBody: string;
    rewardText: (kind: 'STAR' | 'LEAF', confirmed: boolean) => string;
    confirmedWithService: string;
    savedOnDevice: string;
    askTeacherOnlineNote: string;
    pleaseTryAgain: string;
    nextUnavailable: string;
    nextUnavailableBody: string;
    tryAgain: string;
  };
};

const EN_COPY: LearnerCopy = {
  stage: defaultStageCopy,
  supports: defaultSupportsCopy,
  pause: defaultPauseGateCopy,
  sound: { label: 'Sound', on: 'On', off: 'Off', mutedNotice: 'Sound is muted' },
  attempt: {
    questionProgress: (current, total) => `Question ${current} of ${total}`,
    tryAgain: 'Try again',
    helpShowedOrder: 'Help showed the order',
    continueLabel: 'Continue',
    finishActivity: 'Finish activity',
    skipQuestion: 'Skip this question',
    saved: 'Saved on this device',
    saving: 'Saving on this device…',
    notSavedYet: 'Not saved yet',
    retrySave: 'Try saving again',
    saveErrorBody: 'Your latest change is still here. Keep this page open and try saving again.',
    soundUnavailable: 'Sound unavailable',
    askTeacherFailed: 'Ask teacher could not open',
    askTeacherRetrySuffix: 'Try Ask teacher again.',
    adultCanHelp: 'An adult can help',
    adultCanHelpBody: 'Your place is kept. Ask an adult to help with this activity.',
    checkPicturesAgain: 'Check pictures again',
    offlineNote: 'Offline · Your activity stays on this device.',
    openingActivity: 'Opening your saved activity…',
    activityUnavailable: 'Activity unavailable',
    askAdultHeading: 'Ask an adult for help',
  },
  plan: {
    heading: 'Your activities',
    opening: 'Opening your activities…',
    tryAgain: 'Try again',
    savedUnavailable: 'Saved activities unavailable',
    savedUnavailableBody: 'Ask an adult to help check your saved activities.',
    waiting: 'Your activity is waiting',
    upNext: 'Up next',
    questionProgress: (current, total) => `Question ${current} of ${total}`,
    questionCount: (total) => `${total} questions`,
    resumeActivity: 'Resume activity',
    startActivity: 'Start activity',
    allEnded: 'All activities have ended',
    teacherNext: 'Your teacher can help with what comes next.',
    orderAria: 'Your activity order',
    later: 'Later',
    inProgress: 'In progress',
    endedEarly: 'Ended early',
    finished: 'Finished',
    askTeacher: 'Ask teacher',
    askTeacherToFinish: 'Ask teacher to finish',
    askTeacherOnlineNote: 'Classroom Wi-Fi is needed to notify your teacher.',
  },
  result: {
    opening: 'Opening your saved result…',
    askAdultHeading: 'Ask an adult for help',
    completed: 'Activity completed',
    finishedWithSkips: 'Finished with skips',
    stopped: 'Activity stopped',
    takeBreak: 'Take a little break',
    takeBreakBody: 'Take your time. Continue when you are ready.',
    continueLabel: 'Continue',
    askTeacher: 'Ask teacher',
    askTeacherToFinish: 'Ask teacher to finish',
    breakLabel: 'Break',
    nextActivity: 'Next activity',
    nextLabel: (title) => `Next: ${title}`,
    questionCount: (total) => `${total} questions`,
    skippedCount: (count) => `${count} skipped`,
    endedEarlyBody: 'Your teacher will help with what comes next.',
    rewardText: (kind, confirmed) =>
      `${kind === 'STAR' ? 'Star' : 'Leaf'} ${confirmed ? 'confirmed' : 'earned'}`,
    confirmedWithService: 'Confirmed with service',
    savedOnDevice: 'Saved on this device',
    askTeacherOnlineNote: 'Classroom Wi-Fi is needed to notify your teacher.',
    pleaseTryAgain: 'Please try again',
    nextUnavailable: 'Next activity unavailable',
    nextUnavailableBody: 'Your saved result is kept. Ask teacher for help.',
    tryAgain: 'Try again',
  },
};

const MS_COPY: LearnerCopy = {
  lang: 'ms',
  stage: {
    correct: 'Betul!',
    hintBadge: 'Bantuan',
    nextStepBadge: 'Langkah seterusnya',
    selectedBadge: 'Dipilih',
    stepLabel: (step) => `Langkah ${step}`,
    stepSelected: (label, step) => `${label}, dipilih sebagai langkah ${step}`,
    stepAdd: (label) => `Tambah ${label} ke langkah seterusnya`,
    stepHeading: (step) => `Langkah ${step}`,
    chooseCard: 'Pilih kad',
    selectedOrderAria: 'Urutan pilihan anda',
    hintStep1Title: 'Cuba lihat semula',
    hintStep1ThreeOptionsBody:
      'Satu gambar tambahan telah dimalapkan. Pilih daripada gambar yang tinggal.',
    hintStep1TwoOptionsBody: 'Lihat perkataan yang diserlahkan.',
    hintTitle: 'Ini sedikit bantuan',
    hintBody: (label) => `Cari ${label}.`,
    orderStep1Title: 'Langkah seterusnya diserlahkan',
    orderStep1Body: 'Ketik kad yang diserlahkan untuk langkah seterusnya.',
    orderStep1FullTitle: 'Semak urutan anda',
    orderStep1FullBody:
      'Ketik Semak untuk cuba urutan ini, Batal kad terakhir untuk tukar langkah, atau Lagi bantuan untuk contoh.',
    exampleTitle: 'Mari lihat langkah bersama',
    doneWithExample: 'Selesai contoh',
    undoLastCard: 'Batal kad terakhir',
    check: 'Semak',
  },
  supports: {
    replay: 'Ulang',
    turnOnAndReplay: 'Hidupkan bunyi & ulang',
    help: 'Minta bantuan',
    moreHelp: 'Lagi bantuan',
    helpShown: 'Bantuan ditunjukkan',
    breakLabel: 'Rehat',
  },
  pause: {
    pauseTitle: 'Rehat sebentar',
    pauseBody: 'Ambil masa anda. Teruskan apabila sudah bersedia.',
    stopTitle: 'Hentikan aktiviti ini?',
    stopBody: 'Apa yang anda lakukan disimpan. Aktiviti ini akan tamat awal.',
    teacherTitle: 'Minta bantuan guru anda',
    continueLearning: 'Teruskan belajar',
    askTeacher: 'Minta bantuan guru',
    stopThisActivity: 'Hentikan aktiviti ini',
    keepLearning: 'Teruskan belajar',
    stopActivity: 'Hentikan aktiviti',
    stayHere: 'Kekal di sini',
    onlineRequired:
      'Wi-Fi bilik darjah diperlukan untuk memaklumkan guru anda. Sesi ini kekal disimpan.',
  },
  sound: { label: 'Bunyi', on: 'Hidup', off: 'Mati', mutedNotice: 'Bunyi disenyapkan' },
  attempt: {
    questionProgress: (current, total) => `Soalan ${current} daripada ${total}`,
    tryAgain: 'Cuba lagi',
    helpShowedOrder: 'Bantuan menunjukkan urutan',
    continueLabel: 'Teruskan',
    finishActivity: 'Tamatkan aktiviti',
    skipQuestion: 'Langkau soalan ini',
    saved: 'Disimpan pada peranti ini',
    saving: 'Menyimpan pada peranti ini…',
    notSavedYet: 'Belum disimpan',
    retrySave: 'Cuba simpan semula',
    saveErrorBody:
      'Perubahan terkini masih ada di sini. Biarkan halaman ini terbuka dan cuba simpan semula.',
    soundUnavailable: 'Bunyi tidak tersedia',
    askTeacherFailed: 'Minta bantuan guru tidak dapat dibuka',
    askTeacherRetrySuffix: 'Cuba Minta bantuan guru semula.',
    adultCanHelp: 'Orang dewasa boleh membantu',
    adultCanHelpBody: 'Tempat anda disimpan. Minta orang dewasa membantu aktiviti ini.',
    checkPicturesAgain: 'Semak gambar semula',
    offlineNote: 'Luar talian · Aktiviti anda kekal pada peranti ini.',
    openingActivity: 'Membuka aktiviti tersimpan anda…',
    activityUnavailable: 'Aktiviti tidak tersedia',
    askAdultHeading: 'Minta bantuan orang dewasa',
  },
  plan: {
    heading: 'Aktiviti anda',
    opening: 'Membuka aktiviti anda…',
    tryAgain: 'Cuba lagi',
    savedUnavailable: 'Aktiviti tersimpan tidak tersedia',
    savedUnavailableBody: 'Minta orang dewasa membantu menyemak aktiviti tersimpan anda.',
    waiting: 'Aktiviti anda sedang menunggu',
    upNext: 'Seterusnya',
    questionProgress: (current, total) => `Soalan ${current} daripada ${total}`,
    questionCount: (total) => `${total} soalan`,
    resumeActivity: 'Sambung aktiviti',
    startActivity: 'Mula aktiviti',
    allEnded: 'Semua aktiviti telah tamat',
    teacherNext: 'Guru anda boleh membantu untuk langkah seterusnya.',
    orderAria: 'Urutan aktiviti anda',
    later: 'Nanti',
    inProgress: 'Sedang berjalan',
    endedEarly: 'Tamat awal',
    finished: 'Selesai',
    askTeacher: 'Minta bantuan guru',
    askTeacherToFinish: 'Minta bantuan guru untuk tamatkan',
    askTeacherOnlineNote: 'Wi-Fi bilik darjah diperlukan untuk memaklumkan guru anda.',
  },
  result: {
    opening: 'Membuka keputusan tersimpan anda…',
    askAdultHeading: 'Minta bantuan orang dewasa',
    completed: 'Aktiviti selesai',
    finishedWithSkips: 'Selesai dengan langkauan',
    stopped: 'Aktiviti dihentikan',
    takeBreak: 'Rehat sebentar',
    takeBreakBody: 'Ambil masa anda. Teruskan apabila sudah bersedia.',
    continueLabel: 'Teruskan',
    askTeacher: 'Minta bantuan guru',
    askTeacherToFinish: 'Minta bantuan guru untuk tamatkan',
    breakLabel: 'Rehat',
    nextActivity: 'Aktiviti seterusnya',
    nextLabel: (title) => `Seterusnya: ${title}`,
    questionCount: (total) => `${total} soalan`,
    skippedCount: (count) => `${count} dilangkau`,
    endedEarlyBody: 'Guru anda akan membantu untuk langkah seterusnya.',
    rewardText: (kind, confirmed) =>
      `${kind === 'STAR' ? 'Bintang' : 'Daun'} ${confirmed ? 'disahkan' : 'diperoleh'}`,
    confirmedWithService: 'Disahkan oleh perkhidmatan',
    savedOnDevice: 'Disimpan pada peranti ini',
    askTeacherOnlineNote: 'Wi-Fi bilik darjah diperlukan untuk memaklumkan guru anda.',
    pleaseTryAgain: 'Sila cuba lagi',
    nextUnavailable: 'Aktiviti seterusnya tidak tersedia',
    nextUnavailableBody: 'Keputusan tersimpan anda dikekalkan. Minta bantuan guru.',
    tryAgain: 'Cuba lagi',
  },
};

export function learnerCopy(locale: LearnerLocale): LearnerCopy {
  return locale === 'ms' ? MS_COPY : EN_COPY;
}
