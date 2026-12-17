(function () {
  const page = document.body.dataset.page;
  const packagesUrl = '/api/packages';
  const destinationsUrl = '/api/destinations';
  const escapeHtml = function (value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  };
  const money = function (amount) {
    return `KES ${Number(amount).toLocaleString('en-KE')}`;
  };
  const imagePath = function (image, folder) {
    return typeof image === 'string' && /^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(image)
      ? image
      : `${folder}/${encodeURIComponent(image || '')}`;
  };
  const destinationImage = function (image) { return imagePath(image, '/images/destinations'); };
  const packageImage = function (image) { return imagePath(image, '/images/packages'); };
  const imageMarkup = function (src, alt, classes) {
    return `<img class="${classes || ''}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy">`;
  };
  const apiGet = function (url) {
    return fetch(url).then(function (response) {
      if (!response.ok) throw new Error('Unable to load travel information. Please refresh the page.');
      return response.json();
    });
  };
  const showError = function (element, error) {
    if (element) element.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'Something went wrong. Please try again.')}</p>`;
  };

  function destinationCard(destination, full) {
    const link = `/packages.html?destination=${encodeURIComponent(destination.slug)}`;
    return `<article class="destination-card">
      <a class="destination-image" href="${link}" aria-label="Explore ${escapeHtml(destination.name)} packages">
        ${imageMarkup(destinationImage(destination.image), destination.name)}
      </a>
      <div class="destination-title-link"><h3><a href="${link}">${escapeHtml(destination.name)}</a>${full ? `<span class="destination-where">${escapeHtml(destination.location)}</span>` : ''}</h3><a href="${link}" aria-label="Explore ${escapeHtml(destination.name)}">→</a></div>
      ${full ? `<p class="destination-description">${escapeHtml(destination.description)}</p><a class="text-link" href="${link}">View Packages <span>→</span></a>` : ''}
    </article>`;
  }

  function carouselCard(destination) {
    return `<a class="carousel-card" href="/packages.html?destination=${encodeURIComponent(destination.slug)}">${imageMarkup(destinationImage(destination.image), destination.name)}<span class="carousel-card-copy"><h3>${escapeHtml(destination.name)}</h3><p>${escapeHtml(destination.description)}</p></span></a>`;
  }

  function packageCard(item) {
    const available = item.status === 'active';
    const statusLabel = item.status === 'cancelled' ? 'CANCELLED' : item.status === 'sold_out' ? 'SOLD OUT' : '';
    return `<article class="package-card">
      <div class="package-image">${imageMarkup(packageImage(item.image), `${item.title} in ${item.location}`)}${item.featured ? '<span class="package-badge">TRAVELLER FAVOURITE</span>' : ''}${statusLabel ? `<span class="package-status-badge ${item.status}">${statusLabel}</span>` : ''}</div>
      <div class="package-copy"><p class="package-location">${escapeHtml(item.location)}</p><h3>${escapeHtml(item.title)}</h3>
        <div class="package-meta"><span>${Number(item.days)} days</span><span class="rating">★ ${Number(item.rating).toFixed(1)}</span></div>
        <div class="package-bottom"><span class="package-price">${money(item.price)}<small>per person</small></span><div class="package-actions"><button class="text-link details-button" type="button" data-package="${escapeHtml(item.slug)}">Details</button>${available ? `<a class="button button-dark" href="/booking.html?package=${encodeURIComponent(item.slug)}">Book Now</a>` : '<span class="button button-dark button-unavailable" aria-disabled="true">Unavailable</span>'}</div></div>
      </div>
    </article>`;
  }

  function renderHome() {
    Promise.all([apiGet(destinationsUrl), apiGet(packagesUrl)]).then(function (results) {
      const destinations = results[0];
      const packages = results[1];
      const featuredDestinations = destinations.filter(function (item) { return item.featured; }).slice(0, 4);
      const homeDestinations = document.getElementById('home-destinations');
      const carousel = document.getElementById('destination-carousel');
      const cards = document.getElementById('home-packages');
      if (homeDestinations) homeDestinations.innerHTML = featuredDestinations.map(function (item) { return destinationCard(item, false); }).join('');
      if (carousel) carousel.innerHTML = destinations.map(carouselCard).join('');
      if (cards) cards.innerHTML = packages.filter(function (item) { return item.featured; }).slice(0, 6).map(packageCard).join('');
      document.querySelectorAll('#home-destinations img, #destination-carousel img, #home-packages img').forEach(function (image) {
        image.addEventListener('error', function () { image.classList.add('image-missing'); image.setAttribute('aria-hidden', 'true'); }, { once: true });
      });
    }).catch(function (error) {
      showError(document.getElementById('home-destinations'), error);
    });
  }

  function renderDestinations() {
    const host = document.getElementById('all-destinations');
    apiGet(destinationsUrl).then(function (destinations) {
      host.innerHTML = destinations.map(function (item) { return destinationCard(item, true); }).join('');
      host.querySelectorAll('img').forEach(function (image) {
        image.addEventListener('error', function () { image.classList.add('image-missing'); image.setAttribute('aria-hidden', 'true'); }, { once: true });
      });
    }).catch(function (error) { showError(host, error); });
  }

  function renderPackages() {
    const host = document.getElementById('all-packages');
    let allPackages = [];
    apiGet(packagesUrl).then(function (packages) {
      allPackages = packages;
      const destinationSelect = document.getElementById('filter-destination');
      const destinations = Array.from(new Set(packages.map(function (item) { return item.location.split(',')[0].trim(); }))).sort();
      destinationSelect.innerHTML += destinations.map(function (name) { return `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`; }).join('');
      const requestedDestination = new URLSearchParams(window.location.search).get('destination');
      if (requestedDestination) {
        const found = packages.find(function (item) { return item.location.toLowerCase().includes(requestedDestination.replace(/-/g, ' ')); });
        if (found) destinationSelect.value = found.location.split(',')[0].trim();
      }
      const price = document.getElementById('filter-price');
      const priceOutput = document.getElementById('price-output');
      function updatePackages() {
        const location = destinationSelect.value;
        const type = document.getElementById('filter-type').value;
        const maximum = Number(price.value);
        priceOutput.textContent = money(maximum);
        const filtered = allPackages.filter(function (item) {
          return (!location || item.location.startsWith(location)) &&
            (!type || item.type.includes(type)) && item.price <= maximum;
        });
        document.getElementById('package-count').textContent = `${filtered.length} ${filtered.length === 1 ? 'journey' : 'journeys'} to explore`;
        host.innerHTML = filtered.length ? filtered.map(packageCard).join('') : '<p class="empty-state">No packages match those filters yet. Try widening your search or <a href="/contact.html">ask us to create a custom trip</a>.</p>';
        host.querySelectorAll('.details-button').forEach(function (button) {
          button.addEventListener('click', function () { showPackageDetails(allPackages.find(function (item) { return item.slug === button.dataset.package; })); });
        });
        host.querySelectorAll('img').forEach(function (image) {
          image.addEventListener('error', function () { image.classList.add('image-missing'); image.setAttribute('aria-hidden', 'true'); }, { once: true });
        });
      }
      destinationSelect.addEventListener('change', updatePackages);
      document.getElementById('filter-type').addEventListener('change', updatePackages);
      price.addEventListener('input', updatePackages);
      document.getElementById('clear-filters').addEventListener('click', function () {
        destinationSelect.value = '';
        document.getElementById('filter-type').value = '';
        price.value = price.max;
        updatePackages();
      });
      updatePackages();
      const modal = document.getElementById('package-modal');
      modal.querySelector('.modal-close').addEventListener('click', function () { modal.hidden = true; document.body.style.overflow = ''; });
      modal.addEventListener('click', function (event) {
        if (event.target === modal) { modal.hidden = true; document.body.style.overflow = ''; }
      });
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !modal.hidden) { modal.hidden = true; document.body.style.overflow = ''; }
      });
    }).catch(function (error) { showError(host, error); });
  }

  function showPackageDetails(item) {
    if (!item) return;
    const modal = document.getElementById('package-modal');
    const content = document.getElementById('modal-content');
    const list = function (items) { return (items || []).map(function (line) { return `<li>${escapeHtml(line)}</li>`; }).join(''); };
    const unavailable = item.status === 'cancelled' || item.status === 'sold_out';
    const statusNotice = unavailable
      ? `<p class="package-modal-status ${item.status}">${item.status === 'cancelled' ? 'This trip has been cancelled.' : 'This trip is sold out.'}${item.cancel_reason ? ` ${escapeHtml(item.cancel_reason)}` : ''}</p>`
      : '';
    content.innerHTML = `<p class="eyebrow">${escapeHtml(item.location)} · ${Number(item.days)} DAYS</p><h2 class="modal-title" id="modal-title">${escapeHtml(item.title)}</h2>${statusNotice}<p>${escapeHtml(item.description)}</p>
      <div class="package-meta"><span>From ${money(item.price)} per person</span><span class="rating">★ ${Number(item.rating).toFixed(1)} guest rating</span></div>
      <div class="modal-section"><h3>A glimpse of the journey</h3><div class="modal-gallery">${(item.gallery || [item.image]).map(function (image) { return `<div class="modal-gallery-image">${imageMarkup(packageImage(image), `${item.title} experience`)}</div>`; }).join('')}</div></div>
      <div class="modal-section"><h3>Your itinerary</h3><ol>${list(item.itinerary)}</ol></div>
      <div class="modal-section"><h3>Included</h3><ul>${list(item.inclusions)}</ul></div>
      <div class="modal-section"><h3>Not included</h3><ul>${list(item.exclusions)}</ul></div>
      ${unavailable ? '<span class="button button-coral button-unavailable" aria-disabled="true">Unavailable</span>' : `<a class="button button-coral" href="/booking.html?package=${encodeURIComponent(item.slug)}">Book this journey <span>→</span></a>`}`;
    content.querySelectorAll('img').forEach(function (image) {
      image.addEventListener('error', function () { image.classList.add('image-missing'); image.setAttribute('aria-hidden', 'true'); }, { once: true });
    });
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    modal.querySelector('.modal-close').focus();
  }

  function renderBooking() {
    const form = document.getElementById('booking-form');
    const select = document.getElementById('booking-package');
    const dateInput = document.getElementById('travel-date');
    const feedback = document.getElementById('booking-feedback');
    const today = new Date();
    dateInput.min = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    let packages = [];
    let groupDiscountPercent = 10;
    apiGet(packagesUrl).then(function (items) {
      packages = items.filter(function (item) { return item.status === 'active'; });
      select.innerHTML = '<option value="">Choose a package</option>' +
        packages.map(function (item) { return `<option value="${escapeHtml(item.slug)}">${escapeHtml(item.title)} — ${money(item.price)} / person</option>`; }).join('');
      const selectedSlug = new URLSearchParams(window.location.search).get('package');
      if (selectedSlug && items.some(function (item) { return item.slug === selectedSlug; })) select.value = selectedSlug;
      updateEstimate();
    }).catch(function (error) { feedback.textContent = error.message; feedback.classList.add('error'); });
    if (window.siteConfigPromise) {
      window.siteConfigPromise.then(function (config) {
        const configuredDiscount = Number(config.groupDiscountPercent);
        if (Number.isFinite(configuredDiscount) && configuredDiscount >= 0 && configuredDiscount <= 100) {
          groupDiscountPercent = configuredDiscount;
          const discountCopy = document.getElementById('group-discount-copy');
          if (discountCopy) discountCopy.textContent = `${groupDiscountPercent}% off the package total. Your estimate updates as you plan.`;
          updateEstimate();
        }
      }).catch(function (error) { console.error('Unable to load booking settings:', error); });
    }
    function updateEstimate() {
      const item = packages.find(function (entry) { return entry.slug === select.value; });
      const people = Math.max(1, Number(document.getElementById('people').value) || 1);
      const total = item ? item.price * people : 0;
      const discount = people >= 5 ? Math.round(total * groupDiscountPercent / 100) : 0;
      document.getElementById('estimated-total').textContent = item ? money(total - discount) : 'KES —';
      document.getElementById('discount-note').textContent = !item
        ? 'Select a package to see your estimate'
        : discount
          ? `${groupDiscountPercent}% group saving applied (${money(discount)})`
          : `${money(item.price)} per person${people >= 5 || groupDiscountPercent === 0 ? '' : ` · ${groupDiscountPercent}% off for 5+`}`;
    }
    select.addEventListener('change', updateEstimate);
    document.getElementById('people').addEventListener('input', updateEstimate);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      feedback.className = 'form-feedback';
      feedback.textContent = '';
      if (!form.reportValidity()) return;
      const payload = Object.fromEntries(new FormData(form).entries());
      payload.people = Number(payload.people);
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Sending request…';
      fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        .then(function (response) { return response.json().then(function (body) { if (!response.ok) throw new Error(body.error || 'Could not submit booking.'); return body; }); })
        .then(function (result) {
          const number = document.querySelector('.whatsapp-float').href.match(/wa\.me\/([^?]+)/);
          const digits = number ? number[1] : '254700000000';
          const message = encodeURIComponent(`Hello, I submitted booking request ${result.reference} for ${payload.people} traveller(s). Please help me confirm the details.`);
          feedback.className = 'form-feedback success';
          feedback.innerHTML = `Thanks, ${escapeHtml(payload.name)} — your request is in.<br>Reference: <strong>${escapeHtml(result.reference)}</strong><br>Estimated total: <strong>${money(result.total)}</strong>${result.emailWarning ? `<br><span>${escapeHtml(result.emailWarning)}</span>` : ''}<div class="booking-confirmation-actions"><a href="https://wa.me/${digits}?text=${message}" target="_blank" rel="noopener noreferrer">Continue on WhatsApp ↗</a></div>`;
          const paymentActions = feedback.querySelector('.booking-confirmation-actions');
          const paymentButton = document.createElement('button');
          const paymentStatus = document.createElement('span');
          paymentButton.type = 'button';
          paymentButton.className = 'button button-dark';
          paymentButton.textContent = 'Pay with M-Pesa';
          paymentStatus.className = 'payment-feedback';
          paymentActions.appendChild(paymentButton);
          paymentButton.addEventListener('click', function () {
            paymentButton.disabled = true;
            paymentButton.textContent = 'Sending M-Pesa prompt…';
            paymentStatus.textContent = '';
            paymentActions.appendChild(paymentStatus);
            fetch('/api/mpesa/stkpush', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ reference: result.reference, phone: payload.phone })
            })
              .then(function (response) {
                return response.json().then(function (body) {
                  if (!response.ok) throw new Error(body.error || 'Could not start M-Pesa payment.');
                  return body;
                });
              })
              .then(function (payment) {
                paymentButton.textContent = 'M-Pesa prompt sent';
                paymentStatus.textContent = payment.message;
              })
              .catch(function (error) {
                paymentButton.disabled = false;
                paymentButton.textContent = 'Pay with M-Pesa';
                paymentStatus.textContent = error.message;
              });
          });
          form.reset();
          document.getElementById('people').value = 2;
          updateEstimate();
        }).catch(function (error) {
          feedback.className = 'form-feedback error';
          feedback.textContent = error.message;
        }).finally(function () {
          submit.disabled = false;
          submit.innerHTML = 'Send booking request <span>→</span>';
        });
    });
  }

  function renderContact() {
    const form = document.getElementById('contact-form');
    const feedback = document.getElementById('contact-feedback');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      feedback.className = 'form-feedback';
      feedback.textContent = '';
      if (!form.reportValidity()) return;
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Sending…';
      fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) })
        .then(function (response) { return response.json().then(function (body) { if (!response.ok) throw new Error(body.error || 'Could not send your message.'); return body; }); })
        .then(function (result) {
          feedback.className = 'form-feedback success';
          feedback.textContent = result.message;
          form.reset();
        }).catch(function (error) {
          feedback.className = 'form-feedback error';
          feedback.textContent = error.message;
        }).finally(function () {
          submit.disabled = false;
          submit.innerHTML = 'Send your message <span>→</span>';
        });
    });
  }

  if (page === 'home') renderHome();
  if (page === 'destinations') renderDestinations();
  if (page === 'packages') renderPackages();
  if (page === 'booking') renderBooking();
  if (page === 'contact') renderContact();
})();
