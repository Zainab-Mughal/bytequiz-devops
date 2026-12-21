"""
Selenium end-to-end tests for ByteQuiz.

Run against your local machine:
    python test_bytequiz.py

Run against EC2 / the AWS Load Balancer:
    Windows PowerShell:  $env:BYTEQUIZ_URL="http://<ec2-ip-or-load-balancer-dns>"; python test_bytequiz.py
    Linux / macOS:       BYTEQUIZ_URL=http://<ec2-ip-or-load-balancer-dns> python test_bytequiz.py

Optional environment variables:
    BYTEQUIZ_URL         address of the app            (default: http://localhost)
    HEADLESS             "0" to watch the browser      (default: 1 = headless)
    SELENIUM_REMOTE_URL  Selenium Grid / standalone-chrome container, e.g. http://localhost:4444/wd/hub
"""

import os
import time
import unittest

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

BASE_URL = os.getenv("BYTEQUIZ_URL", "http://localhost").rstrip("/")
HEADLESS = os.getenv("HEADLESS", "1") != "0"
REMOTE_URL = os.getenv("SELENIUM_REMOTE_URL")
SCREENSHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "screenshots")


def build_driver():
    options = webdriver.ChromeOptions()
    if HEADLESS:
        options.add_argument("--headless=new")
    options.add_argument("--window-size=1440,1000")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    if os.getenv("CHROME_BINARY"):
        options.binary_location = os.getenv("CHROME_BINARY")
    if REMOTE_URL:
        return webdriver.Remote(command_executor=REMOTE_URL, options=options)
    # Selenium 4.6+ downloads the matching ChromeDriver automatically (Selenium Manager)
    return webdriver.Chrome(options=options)


class ByteQuizTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.makedirs(SCREENSHOT_DIR, exist_ok=True)
        cls.driver = build_driver()
        cls.wait = WebDriverWait(cls.driver, 15)
        print(f"\nTesting ByteQuiz at: {BASE_URL}")

    @classmethod
    def tearDownClass(cls):
        cls.driver.save_screenshot(os.path.join(SCREENSHOT_DIR, "final_state.png"))
        cls.driver.quit()

    def setUp(self):
        self.driver.get(BASE_URL + "/")

    # ---------- helpers ----------
    def bring_into_view(self, element):
        """Scroll instantly to an element and wait until it is visible and clickable."""
        self.driver.execute_script("arguments[0].scrollIntoView({block: 'center', behavior: 'instant'});", element)
        self.wait.until(EC.visibility_of(element))
        self.wait.until(EC.element_to_be_clickable(element))
        time.sleep(0.4)  # let the entrance animation finish
        return element

    def open_track(self, slug):
        cards = self.wait.until(EC.presence_of_all_elements_located((By.CSS_SELECTOR, "[data-testid='track-card']")))
        self.assertGreater(len(cards), 0)
        card = self.driver.find_element(By.CSS_SELECTOR, f"[data-testid='track-card'][data-topic='{slug}']")
        self.bring_into_view(card).click()
        return self.wait.until(EC.visibility_of_element_located((By.ID, "start-dialog")))

    # ---------- tests ----------

    # 1. The page opens with the correct title
    def test_01_page_title(self):
        self.assertIn("ByteQuiz", self.driver.title)

    # 2. A key web element (hero heading) is visible with the expected text
    def test_02_hero_heading_visible(self):
        heading = self.wait.until(EC.visibility_of_element_located((By.ID, "hero-title")))
        self.assertIn("Think fast", heading.text)

    # 3. Frontend -> backend -> database connection is live
    def test_03_backend_and_database_online(self):
        self.wait.until(lambda d: "is-live" in d.find_element(By.ID, "status").get_attribute("class"))
        self.assertIn("db online", self.driver.find_element(By.ID, "status-text").text)
        server = self.driver.find_element(By.ID, "server-name").text
        print(f"   served by: {server}")
        self.assertNotEqual(server, "…")

    # 4. Quiz tracks are loaded from the database (6 topics + mixed mode)
    def test_04_tracks_loaded_from_database(self):
        cards = self.wait.until(EC.presence_of_all_elements_located((By.CSS_SELECTOR, "[data-testid='track-card']")))
        self.assertEqual(len(cards), 7)
        names = [c.get_attribute("data-topic") for c in cards]
        for slug in ["docker", "aws", "linux", "git", "networking", "devops", "mixed"]:
            self.assertIn(slug, names)

    # 5. Leaderboard renders the podium
    def test_05_leaderboard_podium(self):
        slots = self.wait.until(EC.presence_of_all_elements_located((By.CSS_SELECTOR, "[data-testid='podium-slot']")))
        self.assertGreaterEqual(len(slots), 1)

    # 6. Starting a quiz without a player name shows a validation error
    def test_06_name_validation(self):
        self.open_track("docker")
        self.driver.find_element(By.ID, "player-input").clear()
        self.driver.find_element(By.ID, "start-btn").click()
        error = self.wait.until(EC.visibility_of_element_located((By.ID, "start-error")))
        self.assertIn("player name", error.text)

    # 7. Full game: start a quiz, answer all 10 questions, see the result, find it on the leaderboard
    def test_07_play_full_quiz(self):
        d = self.driver
        player = f"selenium_{int(time.time()) % 100000}"
        self.open_track("docker")
        name_input = d.find_element(By.ID, "player-input")
        name_input.clear()
        name_input.send_keys(player)
        d.find_element(By.ID, "start-btn").click()

        self.wait.until(EC.visibility_of_element_located((By.ID, "quiz-view")))
        for i in range(10):
            counter = self.wait.until(EC.visibility_of_element_located((By.ID, "quiz-counter")))
            self.assertIn(f"Question {i + 1} of 10", counter.text)
            options = self.wait.until(EC.presence_of_all_elements_located((By.CSS_SELECTOR, "[data-testid='option']")))
            self.assertEqual(len(options), 4)
            self.wait.until(EC.element_to_be_clickable(options[0])).click()
            next_btn = self.wait.until(EC.element_to_be_clickable((By.ID, "next-btn")))
            if i == 0:
                d.save_screenshot(os.path.join(SCREENSHOT_DIR, "question_answered.png"))
            next_btn.click()

        self.wait.until(EC.visibility_of_element_located((By.ID, "result-view")))
        correct = self.wait.until(EC.visibility_of_element_located((By.ID, "result-correct")))
        self.assertTrue(correct.text.endswith("/10"))
        self.assertTrue(self.driver.find_element(By.ID, "result-rank").text.startswith("#"))
        time.sleep(1.6)  # let the score count-up finish
        d.save_screenshot(os.path.join(SCREENSHOT_DIR, "quiz_result.png"))

        # The finished game is stored in PostgreSQL -> appears in the Docker leaderboard
        d.get(BASE_URL + "/")
        tab = self.wait.until(EC.presence_of_element_located((By.CSS_SELECTOR, "#lb-tabs [data-topic='docker']")))
        self.bring_into_view(tab).click()
        self.wait.until(lambda drv: "docker" in drv.find_element(By.CSS_SELECTOR, "#lb-tabs .is-active").get_attribute("data-topic"))
        board_text = lambda drv: drv.find_element(By.ID, "podium").get_attribute("textContent") + drv.find_element(By.ID, "board").get_attribute("textContent")
        self.wait.until(lambda drv: player in board_text(drv))

    # 8. Answer review is available after finishing (data read back from the database)
    def test_08_review_answers(self):
        d = self.driver
        self.open_track("linux")
        name_input = d.find_element(By.ID, "player-input")
        name_input.clear()
        name_input.send_keys("selenium_review")
        d.find_element(By.ID, "start-btn").click()
        self.wait.until(EC.visibility_of_element_located((By.ID, "quiz-view")))
        for _ in range(10):
            options = self.wait.until(EC.presence_of_all_elements_located((By.CSS_SELECTOR, "[data-testid='option']")))
            self.wait.until(EC.element_to_be_clickable(options[1])).click()
            self.wait.until(EC.element_to_be_clickable((By.ID, "next-btn"))).click()
        review_btn = self.wait.until(EC.element_to_be_clickable((By.ID, "review-btn")))
        review_btn.click()
        items = self.wait.until(EC.presence_of_all_elements_located((By.CSS_SELECTOR, "#review li")))
        self.assertEqual(len(items), 10)


if __name__ == "__main__":
    unittest.main(verbosity=2)
