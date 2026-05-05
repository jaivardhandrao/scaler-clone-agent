document.addEventListener('DOMContentLoaded', () => {
    // Mobile Navigation Toggle
    const mobileNavToggle = document.querySelector('.mobile-nav-toggle');
    const nav = document.querySelector('.nav');

    if (mobileNavToggle && nav) {
        mobileNavToggle.addEventListener('click', () => {
            nav.classList.toggle('active');
            mobileNavToggle.classList.toggle('active');
        });

        // Close nav when a link is clicked (for smooth scroll)
        document.querySelectorAll('.nav-link').forEach(link => {
            link.addEventListener('click', () => {
                if (nav.classList.contains('active')) {
                    nav.classList.remove('active');
                    mobileNavToggle.classList.remove('active');
                }
            });
        });
    }

    // Smooth Scroll for internal links
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            e.preventDefault();

            const targetId = this.getAttribute('href');
            const targetElement = document.querySelector(targetId);

            if (targetElement) {
                window.scrollTo({
                    top: targetElement.offsetTop - (document.querySelector('.header')?.offsetHeight || 0), // Adjust for fixed header
                    behavior: 'smooth'
                });
            }
        });
    });

    // Simple Testimonial Carousel (basic functionality)
    const testimonialCarousel = document.querySelector('.testimonial-carousel');
    if (testimonialCarousel) {
        let scrollInterval;
        const scrollAmount = 300; // Adjust scroll amount as needed
        const scrollSpeed = 3000; // Adjust scroll speed in milliseconds

        const startScrolling = () => {
            scrollInterval = setInterval(() => {
                if (testimonialCarousel.scrollLeft + testimonialCarousel.clientWidth >= testimonialCarousel.scrollWidth) {
                    testimonialCarousel.scrollLeft = 0; // Reset to start
                } else {
                    testimonialCarousel.scrollLeft += scrollAmount;
                }
            }, scrollSpeed);
        };

        const stopScrolling = () => {
            clearInterval(scrollInterval);
        };

        startScrolling();

        testimonialCarousel.addEventListener('mouseenter', stopScrolling);
        testimonialCarousel.addEventListener('mouseleave', startScrolling);
    }
});
