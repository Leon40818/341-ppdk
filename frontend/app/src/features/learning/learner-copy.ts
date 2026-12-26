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
    allEndedNotified: string;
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
    backToActivities: string;
    nextLabel: (title: string) => string;
    sessionProgress: (completed: number, total: number) => string;
    allActivitiesDone: (total: number) => string;
    questionCount: (total: number) => string;
    skippedCount: (count: number) => string;
    attemptedSummary: (attempted: number, total: number) => string;
    stoppedHeading: string;
    stoppedNotifiedSubtitle: string;
    stoppedOfflineSubtitle: string;
    stoppedNotifiedBody: string;
    stoppedOfflineBody: string;
    stoppedRetryNotice: string;
    rewardHeadline: (kind: 'STAR' | 'LEAF') => string;
    rewardText: (kind: 'STAR' | 'LEAF', confirmed: boolean) => string;
    effortHeadline: string;
    effortBody: (
      rewardKind: 'STAR' | 'LEAF',
      resolved: number,
      planned: number,
      skipped: number,
    ) => string;
    allDoneNotifiedTitle: string;
    allDoneNotifiedBody: string;
    allDoneOfflineTitle: string;
    allDoneOfflineBody: string;
    submittedToTeacher: string;
    submittingWork: string;
    savedOfflinePill: string;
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
    allEnded: 'All activities completed',
    allEndedNotified: 'Your teacher has been notified that all activities are finished.',
    teacherNext: 'Please wait calmly for your teacher.',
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
    backToActivities: 'Back to my activities',
    nextLabel: (title) => `Next: ${title}`,
    sessionProgress: (completed, total) => `Activity ${completed} of ${total} completed`,
    allActivitiesDone: (total) =>
      total === 1 ? 'Activity completed!' : `All ${total} activities completed!`,
    questionCount: (total) => `${total} questions`,
    skippedCount: (count) => `${count} skipped`,
    attemptedSummary: (attempted, total) =>
      attempted > 0 ? `${attempted} of ${total} questions completed` : `${total} questions`,
    stoppedHeading: 'Practice stopped',
    stoppedNotifiedSubtitle: 'Your teacher has been notified.',
    stoppedOfflineSubtitle: 'Saved on this device.',
    stoppedNotifiedBody: 'Your progress is saved. Please wait calmly for your teacher.',
    stoppedOfflineBody:
      'Your practice has stopped and your work is saved on this device. Please let your teacher know.',
    stoppedRetryNotice: 'Could not reach your teacher yet. Your work stays saved on this device.',
    rewardHeadline: (kind) => (kind === 'STAR' ? 'You earned a Star!' : 'You earned a Leaf!'),
    rewardText: (kind, confirmed) =>
      `${kind === 'STAR' ? 'Star' : 'Leaf'} ${confirmed ? 'confirmed' : 'earned'}`,
    effortHeadline: 'Nice effort!',
    effortBody: (rewardKind, resolved, planned, skipped) => {
      const rewardName = rewardKind === 'STAR' ? 'Star' : 'Leaf';
      if (resolved > 0) {
        return `You completed ${resolved} of ${planned} questions (${skipped} skipped). Finish every question without skipping next time to earn a ${rewardName}!`;
      }
      return `You skipped ${skipped} of ${planned} questions. Finish every question without skipping next time to earn a ${rewardName}!`;
    },
    allDoneNotifiedTitle: 'Your teacher has been notified.',
    allDoneNotifiedBody:
      'All activities are finished and your work is submitted. Please wait calmly for your teacher.',
    allDoneOfflineTitle: 'All work saved on this device.',
    allDoneOfflineBody: 'Please let your teacher know you have finished all activities.',
    submittedToTeacher: 'Submitted to your teacher',
    submittingWork: 'Submitting your work…',
    savedOfflinePill: 'Saved on this device · Will submit when online',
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
    askTeacher: 'Minta bantuan guru',
  },
  pause: {
    pauseTitle: 'Rehat sebentar',
    pauseBody: 'Ambil masa anda. Teruskan apabila sudah bersedia.',
    stopTitle: 'Hentikan sesi latihan ini?',
    stopBody:
      'Hasil kerja yang selesai disimpan. Guru anda akan dimaklumkan untuk membantu anda menamatkan sesi.',
    teacherTitle: 'Minta bantuan guru anda',
    continueLearning: 'Teruskan belajar',
    askTeacher: 'Minta bantuan guru',
    stopThisActivity: 'Hentikan latihan',
    keepLearning: 'Teruskan belajar',
    stopActivity: 'Hentikan latihan',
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
    allEnded: 'Semua aktiviti telah selesai',
    allEndedNotified: 'Guru anda telah dimaklumkan bahawa semua aktiviti telah selesai.',
    teacherNext: 'Sila tunggu guru anda dengan tenang.',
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
    backToActivities: 'Kembali ke aktiviti saya',
    nextLabel: (title) => `Seterusnya: ${title}`,
    sessionProgress: (completed, total) => `Aktiviti ${completed} daripada ${total} selesai`,
    allActivitiesDone: (total) =>
      total === 1 ? 'Aktiviti selesai!' : `Semua ${total} aktiviti selesai!`,
    questionCount: (total) => `${total} soalan`,
    skippedCount: (count) => `${count} dilangkau`,
    attemptedSummary: (attempted, total) =>
      attempted > 0 ? `${attempted} daripada ${total} soalan diselesaikan` : `${total} soalan`,
    stoppedHeading: 'Latihan dihentikan',
    stoppedNotifiedSubtitle: 'Guru anda telah dimaklumkan.',
    stoppedOfflineSubtitle: 'Disimpan pada peranti ini.',
    stoppedNotifiedBody: 'Kemajuan anda disimpan. Sila tunggu guru anda dengan tenang.',
    stoppedOfflineBody:
      'Latihan dihentikan dan hasil kerja disimpan pada peranti ini. Sila maklumkan guru anda.',
    stoppedRetryNotice:
      'Belum dapat memaklumkan guru. Hasil kerja anda kekal disimpan pada peranti ini.',
    rewardHeadline: (kind) => (kind === 'STAR' ? 'Anda mendapat Bintang!' : 'Anda mendapat Daun!'),
    rewardText: (kind, confirmed) =>
      `${kind === 'STAR' ? 'Bintang' : 'Daun'} ${confirmed ? 'disahkan' : 'diperoleh'}`,
    effortHeadline: 'Usaha yang baik!',
    effortBody: (rewardKind, resolved, planned, skipped) => {
      const rewardName = rewardKind === 'STAR' ? 'Bintang' : 'Daun';
      if (resolved > 0) {
        return `Anda menyelesaikan ${resolved} daripada ${planned} soalan (${skipped} dilangkau). Lengkapkan semua soalan tanpa melangkau lain kali untuk memperoleh ${rewardName}!`;
      }
      return `Anda melangkau ${skipped} daripada ${planned} soalan. Lengkapkan semua soalan tanpa melangkau lain kali untuk memperoleh ${rewardName}!`;
    },
    allDoneNotifiedTitle: 'Guru anda telah dimaklumkan.',
    allDoneNotifiedBody:
      'Semua aktiviti selesai dan hasil kerja anda telah dihantar. Sila tunggu guru anda dengan tenang.',
    allDoneOfflineTitle: 'Semua hasil kerja disimpan pada peranti ini.',
    allDoneOfflineBody: 'Sila maklumkan kepada guru anda bahawa semua aktiviti telah selesai.',
    submittedToTeacher: 'Dihantar kepada guru anda',
    submittingWork: 'Menghantar hasil kerja anda…',
    savedOfflinePill: 'Disimpan pada peranti ini · Akan dihantar apabila dalam talian',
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
