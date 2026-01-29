// Shared sidebar behaviour
(function(){
  const sidebar = document.querySelector('.vertical-sidebar');
  const toggleBtn = document.getElementById('sidebar-toggle');
  const icon = toggleBtn ? toggleBtn.querySelector('i') : null;
  const mobileToggleBtn = document.getElementById('mobile-sidebar-toggle');
  const overlay = document.getElementById('sidebar-overlay');

  function openMobileMenu(){
    sidebar && sidebar.classList.add('mobile-open');
    overlay && overlay.classList.add('active');
  }
  function closeMobileMenu(){
    sidebar && sidebar.classList.remove('mobile-open');
    overlay && overlay.classList.remove('active');
  }

  if(toggleBtn){
    toggleBtn.addEventListener('click', ()=>{
      sidebar.classList.toggle('collapsed');
      sidebar.classList.toggle('expanded');
      if(icon){
        if(sidebar.classList.contains('collapsed')){
          icon.classList.remove('bi-chevron-left'); icon.classList.add('bi-chevron-right');
        } else {
          icon.classList.remove('bi-chevron-right'); icon.classList.add('bi-chevron-left');
        }
      }
      closeMobileMenu();
    });
  }

  if(mobileToggleBtn){
    mobileToggleBtn.addEventListener('click',(e)=>{ e.stopPropagation(); openMobileMenu(); });
  }
  if(overlay){ overlay.addEventListener('click', closeMobileMenu); }

  // Close mobile menu when clicking outside sidebar on small screens
  document.addEventListener('click', (e)=>{
    if(window.innerWidth <= 768){
      if(!e.target.closest('.vertical-sidebar') && !e.target.closest('#mobile-sidebar-toggle')){
        closeMobileMenu();
      }
    }
  });

  // Init responsive state
  function applyResponsiveSidebar(){
    if(!sidebar) return;
    if(window.innerWidth <= 768){
      sidebar.classList.add('collapsed');
      sidebar.classList.remove('expanded');
      if(icon){ icon.classList.remove('bi-chevron-left'); icon.classList.add('bi-chevron-right'); }
    } else {
      sidebar.classList.remove('collapsed');
      sidebar.classList.add('expanded');
      if(icon){ icon.classList.remove('bi-chevron-right'); icon.classList.add('bi-chevron-left'); }
    }
  }
  applyResponsiveSidebar();
  window.addEventListener('resize', applyResponsiveSidebar);
})();