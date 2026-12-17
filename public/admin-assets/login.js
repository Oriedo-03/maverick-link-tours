(function () {
  const error = new URLSearchParams(window.location.search).has('error');
  if (error) document.querySelector('.login-error').hidden = false;
})();
