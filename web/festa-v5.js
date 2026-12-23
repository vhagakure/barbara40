const eventTime = document.querySelector('#event-start');
const countdown = document.querySelector('#countdown');
const countdownValue = document.querySelector('#countdown-value');
const eventStart = new Date(eventTime.dateTime);
const invitationHero = document.querySelector('#invito');
const dayView = document.querySelector('#event-day-view');
const dayMap = document.querySelector('#event-day-map');
const afterView = document.querySelector('#event-after-view');
const memoriesNav = document.querySelector('#memories-nav');
const invitationNav = document.querySelector('#invitation-nav');
const invitationSections = document.querySelectorAll('[data-before-event-day]');
const footerTop = document.querySelector('#footer-top');
const memoriesReel = document.querySelector('#ricordi-video');
const memoriesVideo = document.querySelector('#memories-video');
const memoriesWaiting = document.querySelector('#memories-waiting');
const memoriesPhotos = document.querySelector('#memories-photos');
const memoriesSamples = document.querySelector('#memories-samples');
const memoriesVideoLink = document.querySelector('#memories-video-link');
const memoriesPhotoLink = document.querySelector('#memories-photo-link');
let albumSignature;
const eventEnd = new Date(eventTime.dataset.end);
let nextAlbumCheck = 0;
const eventDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: eventTime.dataset.zone, year: 'numeric', month: '2-digit', day: '2-digit'
});

function calendarDay(date) {
  const parts = Object.fromEntries(eventDayFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000;
}

function renderMemories({ photos = [], video = null, samples = false }) {
  const signature = JSON.stringify({ photos, video, samples });
  if (signature === albumSignature) return;
  albumSignature = signature;

  const photoCards = photos.map(({ url, caption }, index) => {
    const card = document.createElement('figure');
    const open = document.createElement('a');
    const image = document.createElement('img');
    const footer = document.createElement('figcaption');
    const label = document.createElement('span');
    const download = document.createElement('a');
    const title = caption || 'Foto ' + (index + 1);
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener';
    image.src = url;
    image.alt = title;
    image.loading = 'lazy';
    image.decoding = 'async';
    label.textContent = title;
    download.href = url;
    download.download = '';
    download.textContent = 'Scarica';
    open.append(image);
    footer.append(label, download);
    card.append(open, footer);
    return card;
  });

  memoriesPhotos.replaceChildren(...photoCards);
  memoriesPhotos.hidden = photos.length === 0;
  memoriesWaiting.hidden = photos.length > 0;
  memoriesPhotoLink.hidden = photos.length === 0;
  memoriesSamples.hidden = !samples;
  if (video) {
    if (memoriesVideo.getAttribute('src') !== video) memoriesVideo.src = video;
    if (photos.length) memoriesVideo.poster = photos[0].url;
    else memoriesVideo.removeAttribute('poster');
  } else if (memoriesVideo.hasAttribute('src')) {
    memoriesVideo.removeAttribute('src');
    memoriesVideo.removeAttribute('poster');
    memoriesVideo.load();
  }
  memoriesReel.hidden = !video;
  memoriesVideoLink.hidden = !video;
}

function updateCountdown() {
  const now = new Date();
  const today = calendarDay(now);
  const eventDay = calendarDay(eventStart);
  const finished = now >= eventEnd;
  const isEventDay = today === eventDay && !finished;
  const invitationVisible = !isEventDay && !finished;
  dayView.hidden = !isEventDay;
  afterView.hidden = !finished;
  invitationHero.hidden = invitationNav.hidden = !invitationVisible;
  memoriesNav.hidden = !finished;
  for (const section of invitationSections) section.hidden = !invitationVisible;
  footerTop.textContent = invitationVisible ? 'Torna all’invito' : 'Torna in alto';
  if (isEventDay && !dayMap.hasAttribute('src')) dayMap.src = dayMap.dataset.src;
  if (finished && now.getTime() >= nextAlbumCheck) {
    nextAlbumCheck = now.getTime() + 5 * 60000;
    fetch('/api/foto-evento').then(getJson).then(renderMemories).catch(() => {});
  }
  const remaining = eventStart - now;
  if (!Number.isFinite(remaining) || remaining <= 0) {
    countdown.hidden = true;
    return;
  }

  const daysUntilEvent = calendarDay(eventStart) - calendarDay(now);
  const fullHours = Math.floor(remaining / 3600000);
  const days = Math.floor(fullHours / 24);
  const hours = fullHours % 24;

  if (daysUntilEvent === 0) countdownValue.textContent = 'Ci vediamo stasera!';
  else if (daysUntilEvent === 1) countdownValue.textContent = 'Domani ci vediamo!';
  else {
    const daysText = days === 1 ? 'Manca 1 giorno' : 'Mancano ' + days + ' giorni';
    const hoursText = hours > 0 ? ' e ' + hours + (hours === 1 ? ' ora' : ' ore') : '';
    countdownValue.textContent = daysText + hoursText;
  }
  countdown.hidden = false;
}

setInterval(updateCountdown, 60000);
window.addEventListener('pageshow', updateCountdown);
updateCountdown();
