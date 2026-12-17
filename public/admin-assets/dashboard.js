(function () {
  const csrfToken = { value: '' };
  const packageRows = document.getElementById('package-rows');
  const destinationRows = document.getElementById('destination-rows');
  const packageDialog = document.getElementById('package-dialog');
  const destinationDialog = document.getElementById('destination-dialog');
  const packageForm = document.getElementById('package-form');
  const destinationForm = document.getElementById('destination-form');
  const packageDestination = document.getElementById('package-destination');
  const selectedGallery = [];
  const removedGalleryIds = new Set();
  let currentGallery = [];
  let currentBookingId = null;
  let currentMessageId = null;
  let currentMessageRead = false;
  let adminSession = null;
  let currentHeroImage = '';
  let destinations = [];
  let packages = [];
  let mainImageUrl = '';
  let selectedDestinationImage = '';
  let noticeTimer;

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }

  function mediaUrl(image, folder) {
    if (!image) return '';
    if (/^\/uploads\/[a-f0-9-]{36}\.(jpg|png|webp)$/.test(image)) return image;
    if (!/^[^/\\]+$/.test(image)) return '';
    return `${folder}/${encodeURIComponent(image)}`;
  }

  function money(amount) {
    return `KES ${Number(amount || 0).toLocaleString('en-KE')}`;
  }

  function notice(message, isError) {
    const element = document.getElementById('admin-notice');
    element.textContent = message;
    element.classList.toggle('error', Boolean(isError));
    element.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(function () { element.hidden = true; }, 5000);
  }

  async function api(url, options) {
    const request = Object.assign({ credentials: 'same-origin' }, options || {});
    request.headers = Object.assign({}, request.headers || {});
    if (request.method && request.method !== 'GET') request.headers['X-CSRF-Token'] = csrfToken.value;
    if (request.body && !(request.body instanceof FormData) && typeof request.body !== 'string') {
      request.headers['Content-Type'] = 'application/json';
      request.body = JSON.stringify(request.body);
    }
    const response = await fetch(url, request);
    const contentType = response.headers.get('content-type') || '';
    const result = contentType.includes('application/json') ? await response.json() : null;
    if (!response.ok) throw new Error(result && result.error ? result.error : `Request failed (${response.status}).`);
    return result;
  }

  function showView(name) {
    document.querySelectorAll('.admin-view').forEach(function (view) {
      view.hidden = view.id !== `view-${name}`;
      view.classList.toggle('active', !view.hidden);
    });
    document.querySelectorAll('.admin-nav [data-view]').forEach(function (button) {
      button.classList.toggle('active', button.dataset.view === name);
    });
    if (name === 'packages') loadPackages();
    if (name === 'destinations') loadDestinations();
    if (name === 'overview') loadOverview();
    if (name === 'bookings') populateBookingPackages().then(loadBookings);
    if (name === 'messages') loadMessages();
    if (name === 'settings') loadSettings();
    if (name === 'admins') loadAdmins();
  }

  async function loadOverview() {
    try {
      const data = await api('/api/admin/overview');
      document.getElementById('metric-bookings').textContent = Number(data.newBookings).toLocaleString();
      document.getElementById('metric-packages').textContent = Number(data.activePackages).toLocaleString();
      document.getElementById('metric-revenue').textContent = money(data.revenueEstimate);
      const host = document.getElementById('latest-bookings');
      host.innerHTML = data.latestBookings.length ? data.latestBookings.map(function (item) {
        return `<tr><td>${escapeHtml(item.reference)}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.package_title || 'Package removed')}</td><td>${escapeHtml(item.travel_date)}</td><td><span class="status-badge status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span></td><td>${money(item.total)}</td></tr>`;
      }).join('') : '<tr><td colspan="6" class="empty-row">No bookings yet.</td></tr>';
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function populateBookingPackages() {
    try {
      const items = await api('/api/admin/packages');
      const filter = document.getElementById('booking-package-filter');
      const selected = filter.value;
      filter.innerHTML = '<option value="">All packages</option>' +
        items.map(function (item) {
          return `<option value="${item.id}">${escapeHtml(item.title)}</option>`;
        }).join('');
      if (selected) filter.value = selected;
    } catch (error) {
      notice(error.message, true);
    }
  }

  function bookingFilters() {
    const query = new URLSearchParams();
    const status = document.getElementById('booking-status-filter').value;
    const from = document.getElementById('booking-from').value;
    const to = document.getElementById('booking-to').value;
    const packageId = document.getElementById('booking-package-filter').value;
    if (status) query.set('status', status);
    if (from) query.set('from', from);
    if (to) query.set('to', to);
    if (packageId) query.set('package_id', packageId);
    return query;
  }

  async function loadBookings() {
    try {
      const query = bookingFilters();
      const rows = await api(`/api/admin/bookings?${query}`);
      const host = document.getElementById('booking-rows');
      host.innerHTML = rows.length ? rows.map(function (item) {const paymentWarning = Number(item.payment_review_required) === 1
  ? '<small class="payment-review-warning">Payment requires review</small>'
  : '';

return `<tr>
  <td><strong>${escapeHtml(item.reference)}</strong></td>
  <td>${escapeHtml(item.name)}<small>${escapeHtml(item.email)}</small></td>
  <td>${escapeHtml(item.package_title || 'Package removed')}</td>
  <td>${escapeHtml(item.travel_date)}</td>
  <td>
    <span class="status-badge status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
    ${paymentWarning}
  </td>
  <td>${money(item.total)}</td>
  <td><button type="button" class="text-button" data-view-booking="${item.id}">View</button></td>
</tr>`;
      }).join('') : '<tr><td colspan="7" class="empty-row">No bookings match these filters.</td></tr>';
      host.querySelectorAll('[data-view-booking]').forEach(function (button) {
        button.addEventListener('click', function () { openBooking(Number(button.dataset.viewBooking)); });
      });
      document.getElementById('booking-export').href = `/api/admin/bookings/export.csv${query.size ? `?${query}` : ''}`;
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function openBooking(id) {
    try {
      const item = await api(`/api/admin/bookings/${id}`);
      currentBookingId = item.id;
      document.getElementById('booking-reference').textContent = item.reference;
      document.getElementById('booking-detail-content').innerHTML = `
              ${Number(item.payment_review_required) === 1
          ? '<div class="payment-review-warning">⚠ Payment requires manual review. Check the M-Pesa transaction and reconcile or refund as appropriate.</div>'
          : ''}
        <dl class="detail-grid">
          <div><dt>Traveller</dt><dd>${escapeHtml(item.name)}</dd></div>
          <div><dt>Email</dt><dd><a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a></dd></div>
          <div><dt>Phone</dt><dd><a href="tel:${escapeHtml(item.phone.replace(/[^\d+]/g, ''))}">${escapeHtml(item.phone)}</a></dd></div>
          <div><dt>Package</dt><dd>${escapeHtml(item.package_title || 'Package removed')}</dd></div>
          <div><dt>Travel date</dt><dd>${escapeHtml(item.travel_date)}</dd></div>
          <div><dt>Travellers</dt><dd>${Number(item.people)}</dd></div>
          <div><dt>Travel style</dt><dd>${escapeHtml(item.tour_type)}</dd></div>
          <div><dt>Total</dt><dd>${money(item.total)}</dd></div>
          <div class="detail-wide"><dt>Traveller notes</dt><dd>${escapeHtml(item.notes || 'None')}</dd></div>
          <div class="detail-wide"><dt>Submitted</dt><dd>${escapeHtml(item.created_at)}</dd></div>
        </dl>`;
      const form = document.getElementById('booking-form');
      form.elements.status.value = item.status;
      form.elements.admin_notes.value = item.admin_notes || '';
      document.getElementById('booking-dialog').showModal();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function saveBooking(event) {
    event.preventDefault();
    if (!currentBookingId) return;
    const form = document.getElementById('booking-form');
    try {
      await api(`/api/admin/bookings/${currentBookingId}`, {
        method: 'PATCH',
        body: { status: form.elements.status.value, admin_notes: form.elements.admin_notes.value }
      });
      document.getElementById('booking-dialog').close();
      notice('Booking updated.');
      loadBookings();
      loadOverview();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function loadMessages() {
    const query = new URLSearchParams();
    const search = document.getElementById('message-search').value.trim();
    const read = document.getElementById('message-read-filter').value;
    if (search) query.set('q', search);
    if (read) query.set('read', read);
    try {
      const messages = await api(`/api/admin/messages?${query}`);
      const host = document.getElementById('message-rows');
      host.innerHTML = messages.length ? messages.map(function (item) {
        return `<tr><td>${escapeHtml(item.created_at)}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.email)}</td><td>${escapeHtml(item.subject || '—')}</td><td><span class="status-badge ${item.is_read ? '' : 'status-draft'}">${item.is_read ? 'Read' : 'Unread'}</span></td><td><button type="button" class="text-button" data-view-message="${item.id}">View</button></td></tr>`;
      }).join('') : '<tr><td colspan="6" class="empty-row">No messages match your search.</td></tr>';
      host.querySelectorAll('[data-view-message]').forEach(function (button) {
        button.addEventListener('click', function () { openMessage(Number(button.dataset.viewMessage)); });
      });
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function openMessage(id) {
    try {
      const item = await api(`/api/admin/messages/${id}`);
      currentMessageId = item.id;
      currentMessageRead = item.is_read;
      document.getElementById('message-title').textContent = item.subject || `Message from ${item.name}`;
      document.getElementById('message-detail-content').innerHTML = `
        <dl class="detail-grid">
          <div><dt>From</dt><dd>${escapeHtml(item.name)}</dd></div>
          <div><dt>Email</dt><dd><a href="mailto:${escapeHtml(item.email)}">${escapeHtml(item.email)}</a></dd></div>
          <div><dt>Phone</dt><dd>${escapeHtml(item.phone || 'Not provided')}</dd></div>
          <div><dt>Received</dt><dd>${escapeHtml(item.created_at)}</dd></div>
          <div class="detail-wide"><dt>Message</dt><dd class="message-copy">${escapeHtml(item.message)}</dd></div>
        </dl>`;
      document.getElementById('mark-message-read').hidden = item.is_read;
      document.getElementById('message-dialog').showModal();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function markMessageRead() {
    if (!currentMessageId || currentMessageRead) return;
    try {
      await api(`/api/admin/messages/${currentMessageId}/read`, { method: 'PATCH', body: {} });
      currentMessageRead = true;
      document.getElementById('message-dialog').close();
      notice('Message marked as read.');
      loadMessages();
    } catch (error) {
      notice(error.message, true);
    }
  }

  function settingImageUrl(image) {
    if (!image) return '';
    return image.startsWith('/uploads/') ? mediaUrl(image, '') : mediaUrl(image, '/images/hero');
  }

  async function loadSettings() {
    try {
      const settings = await api('/api/admin/settings');
      const form = document.getElementById('settings-form');
      Object.keys(settings).forEach(function (key) {
        if (form.elements[key] && key !== 'hero_image') form.elements[key].value = settings[key];
      });
      currentHeroImage = settingImageUrl(settings.hero_image);
      renderHeroPreview();
    } catch (error) {
      notice(error.message, true);
    }
  }

  function renderHeroPreview() {
    const host = document.getElementById('hero-image-preview');
    host.innerHTML = currentHeroImage ? `<img src="${escapeHtml(currentHeroImage)}" alt="Hero image preview">` : '<span>No hero image selected</span>';
  }

  async function saveSettings(event) {
    event.preventDefault();
    const formData = new FormData(document.getElementById('settings-form'));
    if (!document.getElementById('hero-image').files.length) formData.delete('hero_image');
    try {
      await api('/api/admin/settings', { method: 'PUT', body: formData });
      notice('Settings saved.');
      loadSettings();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function loadAdmins() {
    try {
      const admins = await api('/api/admin/admins');
      const host = document.getElementById('admin-rows');
      host.innerHTML = admins.map(function (item) {
        const ownAccount = adminSession && item.id === adminSession.id;
        return `<tr><td>${escapeHtml(item.email)}${ownAccount ? ' <span class="status-badge">You</span>' : ''}</td><td>${escapeHtml(item.created_at)}</td><td>${ownAccount ? '—' : `<button type="button" class="text-button danger-text" data-remove-admin="${item.id}">Remove</button>`}</td></tr>`;
      }).join('');
      host.querySelectorAll('[data-remove-admin]').forEach(function (button) {
        button.addEventListener('click', function () { removeAdmin(Number(button.dataset.removeAdmin)); });
      });
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function createAdmin(event) {
    event.preventDefault();
    const form = document.getElementById('admin-create-form');
    const data = new FormData(form);
    try {
      await api('/api/admin/admins', {
        method: 'POST',
        body: { email: data.get('email'), password: data.get('password') }
      });
      form.reset();
      notice('Admin account created.');
      loadAdmins();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function removeAdmin(id) {
    if (!window.confirm('Remove this admin account?')) return;
    try {
      await api(`/api/admin/admins/${id}`, { method: 'DELETE' });
      notice('Admin account removed.');
      loadAdmins();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    const form = document.getElementById('password-form');
    const values = new FormData(form);
    try {
      await api('/api/admin/admins/password', {
        method: 'POST',
        body: {
          current_password: values.get('current_password'),
          new_password: values.get('new_password')
        }
      });
      form.reset();
      notice('Password updated.');
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function loadDestinations() {
    const query = new URLSearchParams();
    const search = document.getElementById('destination-search').value.trim();
    const status = document.getElementById('destination-status-filter').value;
    if (search) query.set('q', search);
    if (status) query.set('status', status);
    try {
      destinations = await api(`/api/admin/destinations?${query}`);
      renderDestinations();
      updateDestinationOptions();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function loadPackages() {
    const query = new URLSearchParams();
    const search = document.getElementById('package-search').value.trim();
    const status = document.getElementById('package-status-filter').value;
    if (search) query.set('q', search);
    if (status) query.set('status', status);
    try {
      packages = await api(`/api/admin/packages?${query}`);
      renderPackages();
    } catch (error) {
      notice(error.message, true);
    }
  }

  function packageStatusOptions(selected) {
    return [
      ['active', 'Active'], ['cancelled', 'Cancelled'], ['sold_out', 'Sold out'], ['draft', 'Draft']
    ].map(function (item) {
      return `<option value="${item[0]}" ${selected === item[0] ? 'selected' : ''}>${item[1]}</option>`;
    }).join('');
  }

  function renderPackages() {
    const canReorder = !document.getElementById('package-search').value.trim() &&
      !document.getElementById('package-status-filter').value;
    packageRows.innerHTML = packages.length ? packages.map(function (item) {
      return `<tr data-id="${item.id}" draggable="${canReorder}">
        <td><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.slug)}</small></td>
        <td>${escapeHtml(item.location || item.destination_name || '—')}</td>
        <td>${money(item.price)}</td>
        <td><select class="row-status" data-id="${item.id}" aria-label="Status for ${escapeHtml(item.title)}">${packageStatusOptions(item.status)}</select></td>
        <td class="row-actions"><button type="button" class="text-button" data-edit-package="${item.id}">Edit</button><button type="button" class="text-button cancel-trip" data-cancel-package="${item.id}" ${item.status === 'cancelled' ? 'disabled' : ''}>Cancel trip</button><button type="button" class="text-button danger-text" data-delete-package="${item.id}">Delete</button></td>
      </tr>`;
    }).join('') : '<tr><td colspan="5" class="empty-row">No packages match your search.</td></tr>';
    packageRows.querySelectorAll('[data-edit-package]').forEach(function (button) {
      button.addEventListener('click', function () { openPackageEditor(Number(button.dataset.editPackage)); });
    });
    packageRows.querySelectorAll('[data-delete-package]').forEach(function (button) {
      button.addEventListener('click', function () { deletePackage(Number(button.dataset.deletePackage)); });
    });
    packageRows.querySelectorAll('[data-cancel-package]').forEach(function (button) {
      button.addEventListener('click', function () { cancelPackage(Number(button.dataset.cancelPackage)); });
    });
    packageRows.querySelectorAll('.row-status').forEach(function (select) {
      select.addEventListener('change', function () { updatePackageStatus(Number(select.dataset.id), select.value, select); });
    });
    if (canReorder) attachPackageDragEvents();
  }

  function attachPackageDragEvents() {
    let dragged;
    packageRows.querySelectorAll('tr[draggable="true"]').forEach(function (row) {
      row.addEventListener('dragstart', function (event) {
        dragged = row;
        row.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', row.dataset.id);
      });
      row.addEventListener('dragend', function () {
        row.classList.remove('dragging');
      });
      row.addEventListener('dragover', function (event) {
        event.preventDefault();
        if (!dragged || dragged === row) return;
        const bounds = row.getBoundingClientRect();
        packageRows.insertBefore(dragged, event.clientY < bounds.top + bounds.height / 2 ? row : row.nextSibling);
      });
      row.addEventListener('drop', function (event) {
        event.preventDefault();
        savePackageOrder();
      });
    });
  }

  async function savePackageOrder() {
    const ids = Array.from(packageRows.querySelectorAll('tr[data-id]')).map(function (row) { return Number(row.dataset.id); });
    try {
      await api('/api/admin/packages/reorder', { method: 'PATCH', body: { ids } });
      notice('Package order saved.');
    } catch (error) {
      notice(error.message, true);
      loadPackages();
    }
  }

  async function updatePackageStatus(id, status, select) {
    try {
      if (status === 'cancelled') {
        const reason = window.prompt('Enter the reason for cancelling this trip:');
        if (!reason || !reason.trim()) {
          loadPackages();
          return;
        }
        await api(`/api/admin/packages/${id}/cancel`, { method: 'POST', body: { reason: reason.trim() } });
      } else {
        await api(`/api/admin/packages/${id}/status`, { method: 'PATCH', body: { status } });
      }
      notice('Package status updated.');
      loadPackages();
    } catch (error) {
      notice(error.message, true);
      if (select) loadPackages();
    }
  }

  async function cancelPackage(id) {
    const reason = window.prompt('Enter the reason for cancelling this trip:');
    if (!reason || !reason.trim()) return;
    try {
      await api(`/api/admin/packages/${id}/cancel`, { method: 'POST', body: { reason: reason.trim() } });
      notice('Trip cancelled.');
      loadPackages();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function deletePackage(id) {
    const item = packages.find(function (entry) { return entry.id === id; });
    if (!item || !window.confirm(`Delete "${item.title}"? This cannot be undone.`)) return;
    try {
      await api(`/api/admin/packages/${id}`, { method: 'DELETE' });
      notice('Package deleted.');
      loadPackages();
    } catch (error) {
      notice(error.message, true);
    }
  }

  function renderDestinations() {
    destinationRows.innerHTML = destinations.length ? destinations.map(function (item) {
      return `<tr data-id="${item.id}">
        <td><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.slug)}</small></td>
        <td>${escapeHtml(item.location || '—')}</td>
        <td>${item.featured ? 'Yes' : 'No'}</td>
        <td><span class="status-badge status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span></td>
        <td class="row-actions"><button type="button" class="text-button" data-edit-destination="${item.id}">Edit</button><button type="button" class="text-button danger-text" data-delete-destination="${item.id}">Delete</button></td>
      </tr>`;
    }).join('') : '<tr><td colspan="5" class="empty-row">No destinations match your search.</td></tr>';
    destinationRows.querySelectorAll('[data-edit-destination]').forEach(function (button) {
      button.addEventListener('click', function () { openDestinationEditor(Number(button.dataset.editDestination)); });
    });
    destinationRows.querySelectorAll('[data-delete-destination]').forEach(function (button) {
      button.addEventListener('click', function () { deleteDestination(Number(button.dataset.deleteDestination)); });
    });
  }

  function updateDestinationOptions() {
    const selected = packageDestination.value;
    packageDestination.innerHTML = '<option value="">Select a destination</option>' +
      destinations.map(function (item) {
        return `<option value="${item.id}">${escapeHtml(item.name)}${item.status === 'draft' ? ' (draft)' : ''}</option>`;
      }).join('');
    if (selected) packageDestination.value = selected;
  }

  function clearGalleryState() {
    currentGallery = [];
    selectedGallery.length = 0;
    removedGalleryIds.clear();
    document.getElementById('package-gallery').value = '';
  }

  function renderMainImagePreview() {
    const image = document.getElementById('package-image-preview');
    image.innerHTML = mainImageUrl ? `<img src="${escapeHtml(mainImageUrl)}" alt="Package image preview">` : '<span>No image selected</span>';
  }

  function renderGalleryPreview() {
    const host = document.getElementById('package-gallery-preview');
    const existing = currentGallery.filter(function (item) { return !removedGalleryIds.has(item.id); });
    const cards = existing.map(function (item) {
      const source = mediaUrl(item.image, '/images/packages');
      return `<div class="gallery-preview-card"><img src="${escapeHtml(source)}" alt="Gallery image"><button type="button" data-remove-gallery="${item.id}" aria-label="Remove gallery image">×</button></div>`;
    });
    const pending = selectedGallery.map(function (file, index) {
      const source = URL.createObjectURL(file);
      return `<div class="gallery-preview-card"><img src="${source}" alt="New gallery image"><button type="button" data-remove-pending="${index}" aria-label="Remove selected image">×</button></div>`;
    });
    host.innerHTML = cards.concat(pending).join('') || '<span>No gallery images selected</span>';
    host.querySelectorAll('[data-remove-gallery]').forEach(function (button) {
      button.addEventListener('click', function () {
        removedGalleryIds.add(Number(button.dataset.removeGallery));
        renderGalleryPreview();
      });
    });
    host.querySelectorAll('[data-remove-pending]').forEach(function (button) {
      button.addEventListener('click', function () {
        selectedGallery.splice(Number(button.dataset.removePending), 1);
        renderGalleryPreview();
      });
    });
  }

  function addLine(editor, value) {
    const row = document.createElement('div');
    row.className = 'line-item';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 500;
    input.value = value || '';
    input.setAttribute('aria-label', `${editor.dataset.list} line`);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Remove line');
    remove.addEventListener('click', function () { row.remove(); });
    row.append(input, remove);
    editor.querySelector('.line-items').appendChild(row);
  }

  function setLines(name, values) {
    const editor = document.querySelector(`.line-editor[data-list="${name}"]`);
    editor.querySelector('.line-items').replaceChildren();
    (values || []).forEach(function (value) { addLine(editor, value); });
    if (!values || !values.length) addLine(editor, '');
  }

  function getLines(name) {
    return Array.from(document.querySelectorAll(`.line-editor[data-list="${name}"] .line-item input`))
      .map(function (input) { return input.value.trim(); }).filter(Boolean);
  }

  function resetPackageForm(item) {
    packageForm.reset();
    packageForm.elements.id.value = item ? item.id : '';
    document.getElementById('package-form-title').textContent = item ? 'Edit package' : 'Add package';
    packageForm.elements.status.value = item ? item.status : 'draft';
    packageForm.elements.sort_order.value = item ? item.sort_order : '';
    packageForm.elements.rating.value = item ? item.rating : '0';
    packageForm.elements.type.value = item ? item.type : 'all';
    packageForm.elements.featured.checked = Boolean(item && item.featured);
    packageForm.elements.destination_id.value = item && item.destination_id ? item.destination_id : '';
    setLines('itinerary', item ? item.itinerary : []);
    setLines('inclusions', item ? item.inclusions : []);
    setLines('exclusions', item ? item.exclusions : []);
    document.querySelector('.cancellation-reason').hidden = !(item && item.status === 'cancelled');
    mainImageUrl = item ? mediaUrl(item.image, '/images/packages') : '';
    renderMainImagePreview();
    clearGalleryState();
    currentGallery = item && Array.isArray(item.gallery) ? item.gallery.slice() : [];
    renderGalleryPreview();
  }

  async function openPackageEditor(id) {
    try {
      if (destinations.length === 0) destinations = await api('/api/admin/destinations');
      updateDestinationOptions();
      const item = id ? await api(`/api/admin/packages/${id}`) : null;
      resetPackageForm(item);
      packageDialog.showModal();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function savePackage(event) {
    event.preventDefault();
    const formData = new FormData(packageForm);
    const id = packageForm.elements.id.value;
    formData.delete('gallery');
    formData.delete('removeGalleryIds');
    if (!document.getElementById('package-main-image').files.length) formData.delete('image');
    formData.set('itinerary', JSON.stringify(getLines('itinerary')));
    formData.set('inclusions', JSON.stringify(getLines('inclusions')));
    formData.set('exclusions', JSON.stringify(getLines('exclusions')));
    formData.set('removeGalleryIds', JSON.stringify(Array.from(removedGalleryIds)));
    selectedGallery.forEach(function (file) { formData.append('gallery', file); });
    try {
      await api(id ? `/api/admin/packages/${id}` : '/api/admin/packages', {
        method: id ? 'PUT' : 'POST',
        body: formData
      });
      packageDialog.close();
      notice(id ? 'Package updated.' : 'Package created.');
      loadPackages();
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function openDestinationEditor(id) {
    try {
      const item = id ? await api(`/api/admin/destinations/${id}`) : null;
      destinationForm.reset();
      destinationForm.elements.id.value = item ? item.id : '';
      document.getElementById('destination-form-title').textContent = item ? 'Edit destination' : 'Add destination';
      destinationForm.elements.status.value = item ? item.status : 'draft';
      destinationForm.elements.sort_order.value = item ? item.sort_order : '';
      destinationForm.elements.featured.checked = Boolean(item && item.featured);
      selectedDestinationImage = item ? mediaUrl(item.image, '/images/destinations') : '';
      document.getElementById('destination-image').value = '';
      renderDestinationImagePreview();
      if (item) {
        ['name', 'slug', 'location', 'description'].forEach(function (field) {
          destinationForm.elements[field].value = item[field] || '';
        });
      }
      destinationDialog.showModal();
    } catch (error) {
      notice(error.message, true);
    }
  }

  function renderDestinationImagePreview() {
    const image = document.getElementById('destination-image-preview');
    image.innerHTML = selectedDestinationImage ? `<img src="${escapeHtml(selectedDestinationImage)}" alt="Destination image preview">` : '<span>No image selected</span>';
  }

  async function saveDestination(event) {
    event.preventDefault();
    const formData = new FormData(destinationForm);
    const id = destinationForm.elements.id.value;
    if (!document.getElementById('destination-image').files.length) formData.delete('image');
    try {
      await api(id ? `/api/admin/destinations/${id}` : '/api/admin/destinations', {
        method: id ? 'PUT' : 'POST',
        body: formData
      });
      destinationDialog.close();
      notice(id ? 'Destination updated.' : 'Destination created.');
      await loadDestinations();
      if (document.getElementById('view-packages').classList.contains('active')) {
        await loadPackages();
      }
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function deleteDestination(id) {
    const item = destinations.find(function (entry) { return entry.id === id; });
    if (!item || !window.confirm(`Delete "${item.name}"? Packages assigned to it will remain without a destination.`)) return;
    try {
      await api(`/api/admin/destinations/${id}`, { method: 'DELETE' });
      notice('Destination deleted.');
      loadDestinations();
    } catch (error) {
      notice(error.message, true);
    }
  }

  function bindEvents() {
    document.querySelectorAll('.admin-nav [data-view]').forEach(function (button) {
      button.addEventListener('click', function () { showView(button.dataset.view); });
    });
    document.querySelectorAll('[data-go]').forEach(function (button) {
      button.addEventListener('click', function () { showView(button.dataset.go); });
    });
    document.getElementById('admin-logout').addEventListener('click', async function () {
      try {
        await api('/admin/logout', { method: 'POST' });
        window.location.assign('/admin/login');
      } catch (error) {
        notice(error.message, true);
      }
    });
    document.getElementById('add-package').addEventListener('click', function () { openPackageEditor(null); });
    document.getElementById('add-destination').addEventListener('click', function () { openDestinationEditor(null); });
    document.getElementById('package-search').addEventListener('input', loadPackages);
    document.getElementById('package-status-filter').addEventListener('change', loadPackages);
    document.getElementById('destination-search').addEventListener('input', loadDestinations);
    document.getElementById('destination-status-filter').addEventListener('change', loadDestinations);
    ['booking-status-filter', 'booking-from', 'booking-to', 'booking-package-filter'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', loadBookings);
    });
    document.getElementById('booking-clear-filters').addEventListener('click', function () {
      document.getElementById('booking-status-filter').value = '';
      document.getElementById('booking-from').value = '';
      document.getElementById('booking-to').value = '';
      document.getElementById('booking-package-filter').value = '';
      loadBookings();
    });
    packageForm.addEventListener('submit', savePackage);
    destinationForm.addEventListener('submit', saveDestination);
    document.getElementById('booking-form').addEventListener('submit', saveBooking);
    document.getElementById('message-search').addEventListener('input', loadMessages);
    document.getElementById('message-read-filter').addEventListener('change', loadMessages);
    document.getElementById('mark-message-read').addEventListener('click', markMessageRead);
    document.getElementById('settings-form').addEventListener('submit', saveSettings);
    document.getElementById('admin-create-form').addEventListener('submit', createAdmin);
    document.getElementById('password-form').addEventListener('submit', changePassword);
    document.querySelectorAll('[data-close-dialog]').forEach(function (button) {
      button.addEventListener('click', function () { button.closest('dialog').close(); });
    });
    document.querySelectorAll('[data-add-line]').forEach(function (button) {
      button.addEventListener('click', function () { addLine(button.closest('.line-editor'), ''); });
    });
    packageForm.elements.status.addEventListener('change', function () {
      document.querySelector('.cancellation-reason').hidden = packageForm.elements.status.value !== 'cancelled';
    });
    packageForm.elements.title.addEventListener('input', function () {
      if (!packageForm.elements.id.value) {
        packageForm.elements.slug.value = packageForm.elements.title.value
          .toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      }
    });
    document.getElementById('package-main-image').addEventListener('change', function (event) {
      if (event.target.files[0]) {
        mainImageUrl = URL.createObjectURL(event.target.files[0]);
        renderMainImagePreview();
      }
    });
    document.getElementById('package-gallery').addEventListener('change', function (event) {
      selectedGallery.push.apply(selectedGallery, Array.from(event.target.files));
      event.target.value = '';
      renderGalleryPreview();
    });
    document.getElementById('destination-image').addEventListener('change', function (event) {
      if (event.target.files[0]) {
        selectedDestinationImage = URL.createObjectURL(event.target.files[0]);
        renderDestinationImagePreview();
      }
    });
    document.getElementById('hero-image').addEventListener('change', function (event) {
      if (event.target.files[0]) {
        currentHeroImage = URL.createObjectURL(event.target.files[0]);
        renderHeroPreview();
      }
    });
  }

  async function init() {
    try {
      const session = await api('/api/admin/session');
      csrfToken.value = session.csrfToken;
      adminSession = session.admin;
      document.getElementById('admin-email').textContent = session.admin.email;
      bindEvents();
      updateDestinationOptions();
      showView('overview');
    } catch (error) {
      window.location.assign('/admin/login');
    }
  }

  init();
})();
