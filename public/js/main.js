(function () {
  const navItems = [
    ['Home', '/'], ['About', '/about.html'], ['Destinations', '/destinations.html'],
    ['Tour Packages', '/packages.html'], ['Services', '/services.html'], ['Contact', '/contact.html']
  ];
  const currentPath = window.location.pathname;
  const activePath = currentPath === '/index.html' ? '/' : currentPath;
  const header = document.getElementById('site-header');
  if (header) {
    header.innerHTML = `
      <header class="site-header">
        <div class="nav-inner">
          <a class="brand" href="/" aria-label="Maverick Link Tours and Travel home"><img class="brand-logo" src="/images/maverick-link-logo.jpeg" alt="Maverick Link Tours and Travel"></a>
          <button class="menu-toggle" type="button" aria-label="Open navigation menu" aria-expanded="false">☰</button>
          <nav aria-label="Main navigation"><ul class="nav-links">${navItems.map(([label, href]) => `<li><a href="${href}" ${activePath === href ? 'aria-current="page"' : ''}>${label}</a></li>`).join('')}</ul></nav>
          <div class="nav-actions"><a class="search-link" href="/packages.html" aria-label="Browse tour packages">⌕</a><a class="button button-coral nav-book" href="/booking.html">Book Now</a></div>
        </div>
      </header>`;
    const toggle = header.querySelector('.menu-toggle');
    const links = header.querySelector('.nav-links');
    toggle.addEventListener('click', function () {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
      toggle.textContent = open ? '×' : '☰';
    });
    links.addEventListener('click', function (event) {
      if (event.target.closest('a')) {
        links.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', 'Open navigation menu');
        toggle.textContent = '☰';
      }
    });
    const siteHeader = header.querySelector('.site-header');
    const updateHeader = function () { siteHeader.classList.toggle('scrolled', window.scrollY > 8); };
    updateHeader();
    window.addEventListener('scroll', updateHeader, { passive: true });
  }

  const footer = document.getElementById('site-footer');
  if (footer) {
    footer.innerHTML = `
      <footer class="site-footer"><div class="container">
        <div class="footer-grid">
          <div class="footer-about"><a class="brand footer-brand" href="/" aria-label="Maverick Link Tours and Travel home"><img class="brand-logo" src="/images/maverick-link-logo.jpeg" alt="Maverick Link Tours and Travel"></a><p>Thoughtful journeys, rooted in Kenya and made for the way you love to travel.</p><div class="footer-social"><a href="https://www.instagram.com/" aria-label="Instagram">ig</a><a href="https://www.facebook.com/" aria-label="Facebook">f</a><a href="https://www.linkedin.com/" aria-label="LinkedIn">in</a></div></div>
          <div class="footer-column"><h3>Explore</h3><ul><li><a href="/destinations.html">Destinations</a></li><li><a href="/packages.html">Tour packages</a></li><li><a href="/services.html">Our services</a></li><li><a href="/about.html">About us</a></li></ul></div>
          <div class="footer-column"><h3>Plan with us</h3><ul><li><a href="/booking.html">Plan your trip</a></li><li><a href="/payment.html">Payment information</a></li><li><a href="/contact.html">Contact our team</a></li><li><a href="https://wa.me/254700000000" data-whatsapp>WhatsApp us</a></li></ul></div>
          <div class="footer-column"><h3>Say hello</h3><ul><li><a href="mailto:mavericklinktoursandtravel@gmail.com" data-contact-email>mavericklinktoursandtravel@gmail.com</a></li><li><a href="tel:0793830217" data-contact-phone>0793 830217</a></li><li><p>Nairobi, Kenya</p></li></ul></div>
        </div>
        <div class="footer-bottom"><span>© ${new Date().getFullYear()} Tours and Travel. All rights reserved.</span><span>Made with care in Kenya.</span></div>
      </div></footer>`;
  }

  const whatsapp = document.createElement('a');
  whatsapp.className = 'whatsapp-float';
  whatsapp.href = 'https://wa.me/254700000000?text=Hello%20Tours%20and%20Travel%2C%20I%27d%20like%20help%20planning%20a%20trip.';
  whatsapp.target = '_blank';
  whatsapp.rel = 'noopener noreferrer';
  whatsapp.setAttribute('aria-label', 'Chat with us on WhatsApp');
  whatsapp.textContent = '◉';
  document.body.appendChild(whatsapp);

  document.querySelectorAll('img').forEach(function (image) {
    image.addEventListener('error', function () {
      image.classList.add('image-missing');
      image.setAttribute('aria-hidden', 'true');
    }, { once: true });
  });

  document.querySelectorAll('.carousel-arrow').forEach(function (button) {
    button.addEventListener('click', function () {
      const track = button.closest('.carousel-wrap').querySelector('.carousel-track');
      track.scrollBy({ left: Number(button.dataset.scroll) * Math.max(260, track.clientWidth * .72), behavior: 'smooth' });
    });
  });

  if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.documentElement.classList.add('reveal-ready');
    const observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: .12 });
    document.querySelectorAll('[data-reveal]').forEach(function (element) { observer.observe(element); });
  }

  window.siteConfigPromise = fetch('/api/config').then(function (response) {
    if (!response.ok) throw new Error('Could not load site contact details.');
    return response.json();
  }).then(function (config) {
    window.siteConfig = config;
    const digits = String(config.whatsappNumber || '').replace(/\D/g, '');
    if (digits) {
      whatsapp.href = `https://wa.me/${digits}?text=${encodeURIComponent('Hello Tours and Travel, I would like help planning a trip.')}`;
      document.querySelectorAll('[data-whatsapp]').forEach(function (link) {
        link.href = `https://wa.me/${digits}?text=${encodeURIComponent('Hello Tours and Travel, I would like help planning a trip.')}`;
      });
    }
    if (config.contactEmail) {
      document.querySelectorAll('[data-contact-email]').forEach(function (link) {
        link.href = `mailto:${config.contactEmail}`;
        link.textContent = config.contactEmail;
      });
      const contactEmail = document.getElementById('contact-email');
      if (contactEmail) { contactEmail.href = `mailto:${config.contactEmail}`; contactEmail.textContent = config.contactEmail; }
    }
    if (config.contactPhone) {
      const phoneHref = config.contactPhone.replace(/[^\d+]/g, '');
      document.querySelectorAll('[data-contact-phone]').forEach(function (link) {
        link.href = `tel:${phoneHref}`;
        link.textContent = config.contactPhone;
      });
      const contactPhone = document.getElementById('contact-phone');
      if (contactPhone) { contactPhone.href = `tel:${phoneHref}`; contactPhone.textContent = config.contactPhone; }
    }
    if (config.heroImage) {
      const heroImage = document.querySelector('.hero-image');
      if (heroImage) {
        heroImage.src = config.heroImage.startsWith('/uploads/')
          ? config.heroImage
          : `/images/hero/${encodeURIComponent(config.heroImage)}`;
      }
    }
    return config;
  });
  window.siteConfigPromise.catch(function (error) { console.error(error); });
})();
